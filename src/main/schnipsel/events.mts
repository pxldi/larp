// schnipsel's event stream on wusel's side: the events seen so far, the catch-up over GET /events?since=, and the
// WebSocket /api/v1/live that reconnects by itself. The socket comes from outside, so the tests use a fake one.
import type * as S from './api.mts'
import { readCursorMessage, type CursorMessage } from '../../../shared/cursors.mts'

/** The events seen so far (catch-up and live), oldest first, and the id to continue after. */
export class EventLog {
  cursor: number | null
  #events: S.SchnipselEvent[] = []
  #ids = new Set<number>()
  #max: number

  constructor(cursor: number | null = null, max = 5000) {
    this.cursor = cursor
    this.#max = max
  }

  /** Keep the events not seen yet; returns them. Ids only grow, so the cursor is the largest one. */
  add(list: readonly S.SchnipselEvent[]): S.SchnipselEvent[] {
    const fresh = list.filter((e) => !this.#ids.has(e.id))
    for (const e of fresh) {
      this.#ids.add(e.id)
      this.#events.push(e)
      if (this.cursor == null || e.id > this.cursor) this.cursor = e.id
    }
    if (fresh.length) this.#events.sort((a, b) => a.id - b.id)
    while (this.#events.length > this.#max) this.#ids.delete(this.#events.shift()!.id)
    return fresh
  }

  /** Move the cursor forward without events (the board's lastEventId when nothing was caught up). */
  advance(id: number): void {
    if (this.cursor == null || id > this.cursor) this.cursor = id
  }

  forCard(key: string): S.SchnipselEvent[] {
    return this.#events.filter((e) => e.cardKey === key)
  }

  /** The time of the newest event per card. */
  touched(): Map<string, string> {
    const out = new Map<string, string>()
    for (const e of this.#events) if (e.cardKey) out.set(e.cardKey, e.at)
    return out
  }
}

/**
 * Every event after `since`, page by page. After `maxPages` full pages it stops with `complete: false`: a
 * client that was away that long fetches the board anyway and does not need each event.
 */
export async function catchUp(
  fetchPage: (since: number) => Promise<S.EventsPage>,
  since: number,
  maxPages = 20
): Promise<{ events: S.SchnipselEvent[]; cursor: number; complete: boolean }> {
  const events: S.SchnipselEvent[] = []
  let cursor = since
  for (let n = 0; n < maxPages; n++) {
    const page = await fetchPage(cursor)
    events.push(...page.events)
    // lastEventId is the `since` given when the page was empty, so the cursor never goes back.
    cursor = Math.max(cursor, page.lastEventId)
    if (!page.more) return { events, cursor, complete: true }
  }
  return { events, cursor, complete: false }
}

/** The part of a `ws` WebSocket the feed uses. */
export interface SocketLike {
  on(event: 'open' | 'ping', fn: () => void): unknown
  on(event: 'message', fn: (data: unknown) => void): unknown
  on(event: 'close', fn: (code: number) => void): unknown
  on(event: 'error', fn: (err: Error) => void): unknown
  send(data: string): void
  close(): void
  terminate(): void
}

export interface LiveOptions {
  /** Open the socket; `since` asks the server to replay what came after it. */
  connect(since: number | null): SocketLike
  /** The id to continue after, read at every (re)connect. */
  cursor(): number | null
  onHello(me: S.Me, lastEventId: number): void
  onEvent(e: S.SchnipselEvent): void
  /** Someone else's pointer on the board this feed joined. */
  onCursor?(m: CursorMessage): void
  /** The socket that said hello closed: the others' pointers went with it, and they send theirs again after the reconnect. */
  onDown?(): void
  /** Waits before the 1st, 2nd … reconnect; the last one repeats. */
  backoff?: number[]
  /** The server pings every 30 s; a socket silent for this long is dead. */
  heartbeatMs?: number
  log?: (msg: string) => void
}

/** WebSocket /api/v1/live that comes back after every drop and replays what it missed (`?since=`). */
export class LiveFeed {
  #o: LiveOptions
  #sock: SocketLike | null = null
  #retry: ReturnType<typeof setTimeout> | null = null
  #quiet: ReturnType<typeof setTimeout> | null = null
  #attempt = 0
  #stopped = true
  /** The socket said hello and has not closed since: frames can go out. */
  #ready = false
  /** The board joined for live cursors. The server forgets it when the socket closes, so every hello sends it again. */
  #board: number | null = null

  constructor(o: LiveOptions) {
    this.#o = o
  }

  start(): void {
    if (!this.#stopped) return
    this.#stopped = false
    this.#open()
  }

  stop(): void {
    this.#stopped = true
    if (this.#retry) clearTimeout(this.#retry)
    if (this.#quiet) clearTimeout(this.#quiet)
    this.#retry = this.#quiet = null
    const s = this.#sock
    this.#sock = null
    this.#ready = false
    s?.terminate()
  }

  /** Sends a frame when the socket is up; one sent while it is down is dropped (a pointer is only worth its moment). */
  send(m: S.LiveClientMessage): void {
    if (!this.#ready || !this.#sock) return
    try {
      this.#sock.send(JSON.stringify(m))
    } catch {
      /* closing; the close handler reconnects */
    }
  }

  /** Which board's pointers this feed takes part in, or none. */
  join(boardId: number | null): void {
    if (this.#board === boardId) return
    this.#board = boardId
    this.send({ t: 'join', boardId })
  }

  #open(): void {
    let sock: SocketLike
    try {
      sock = this.#o.connect(this.#o.cursor())
    } catch (e) {
      this.#o.log?.(`live: ${(e as Error).message}`)
      this.#again()
      return
    }
    this.#sock = sock
    const alive = (): void => {
      if (this.#quiet) clearTimeout(this.#quiet)
      this.#quiet = setTimeout(() => sock.terminate(), this.#o.heartbeatMs ?? 75_000)
    }
    sock.on('open', alive)
    sock.on('ping', alive)
    sock.on('message', (data) => {
      alive()
      let m: S.LiveMessage
      try {
        m = JSON.parse(String(data)) as S.LiveMessage
      } catch {
        return
      }
      if (m.t === 'hello') {
        this.#attempt = 0
        this.#ready = true
        if (this.#board !== null) this.send({ t: 'join', boardId: this.#board })
        this.#o.onHello(m.me, m.lastEventId)
      } else if (m.t === 'event') this.#o.onEvent(m.event)
      else if (m.t === 'cursor') {
        const c = readCursorMessage(m)
        if (c) this.#o.onCursor?.(c)
      }
    })
    sock.on('error', (err) => this.#o.log?.(`live: ${err.message}`))
    sock.on('close', () => {
      if (this.#sock !== sock) return
      this.#sock = null
      const was = this.#ready
      this.#ready = false
      if (was) this.#o.onDown?.()
      if (this.#quiet) clearTimeout(this.#quiet)
      this.#again()
    })
  }

  #again(): void {
    if (this.#stopped) return
    const steps = this.#o.backoff ?? [1_000, 2_000, 5_000, 10_000, 30_000]
    const wait = steps[Math.min(this.#attempt, steps.length - 1)]
    this.#attempt++
    this.#retry = setTimeout(() => {
      this.#retry = null
      if (!this.#stopped) this.#open()
    }, wait)
  }
}
