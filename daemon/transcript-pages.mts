// A transcript from its end, page by page, for clients that must not load all of it (the Android app). A page is found
// by reading the file backwards, so opening a chat costs the same whether the file holds 1 MB or 700 MB.
import { existsSync } from 'node:fs'
import { open } from 'node:fs/promises'
import type { TranscriptItem, TranscriptPage } from '../shared/protocol.ts'
import { claudeParser, follow, type LineParser } from './transcript.mts'

const CHUNK = 256 * 1024
/** A page ends here even with few items in it: lines that hold pictures can be megabytes long. */
const MAX_SCAN = 24 * 1024 * 1024
const MAX_ARG = 4000

const SHOWN = new Set<TranscriptItem['k']>(['user', 'assistant', 'tool', 'result', 'turn', 'recap', 'compact', 'agent', 'queue'])

/** Prepares parsed items for the client; see `light`. */
export type View = (items: TranscriptItem[]) => TranscriptItem[]

const cut = (v: unknown): unknown => (typeof v === 'string' && v.length > MAX_ARG ? `${v.slice(0, MAX_ARG)}\n…` : v)

/**
 * What a page client draws: no token counts, long arguments cut. `picture` turns a data URL into a
 * reference the client can fetch; without it only the number of pictures is left.
 */
export function light(items: TranscriptItem[], picture: (dataUrl: string) => string = () => ''): TranscriptItem[] {
  return items
    .filter((it) => SHOWN.has(it.k))
    .map((it) => {
      if ((it.k === 'user' || it.k === 'result' || it.k === 'queue') && it.images) return { ...it, images: it.images.map((u) => (u.startsWith('data:') ? picture(u) : u)) }
      if (it.k === 'tool') return { ...it, args: Object.fromEntries(Object.entries(it.args).map(([k, v]) => [k, cut(v)])) }
      return it
    })
}

/**
 * The last `want` items (or a few more) that end before byte `before`, or before the end of the file. `end` is the
 * offset after the last complete line read, where `follow` goes on. A parser that pairs lines (agy) starts anew on each
 * page, so a call at the very end of one page can miss its result.
 */
export async function readPage(
  path: string,
  want: number,
  before: number | null = null,
  parser: () => LineParser = () => claudeParser(),
  view: View = light
): Promise<{ items: TranscriptItem[]; before: number | null; end: number }> {
  if (!existsSync(path)) return { items: [], before: null, end: 0 }
  const fh = await open(path, 'r')
  try {
    const size = (await fh.stat()).size
    const stop = Math.min(before ?? size, size)
    let start = stop
    let buf: Buffer = Buffer.alloc(0)
    let step = CHUNK
    for (;;) {
      const from = Math.max(0, start - step)
      const head = Buffer.alloc(start - from)
      let got = 0
      while (got < head.length) {
        const { bytesRead } = await fh.read(head, got, head.length - got, from + got)
        if (!bytesRead) break
        got += bytesRead
      }
      buf = Buffer.concat([head, buf])
      start = from
      // The first line is cut unless the read reached the start of the file; the last may still be being written.
      const first = start === 0 ? 0 : buf.indexOf(0x0a) + 1
      const last = buf.lastIndexOf(0x0a) + 1
      if (start === 0 || (first > 0 && last > first)) {
        const parse = parser()
        const lines = buf.subarray(first, last).toString('utf8').split('\n')
        const items = lines.flatMap((l) => (l.trim() ? parse(l) : []))
        const shown = items.filter((it) => SHOWN.has(it.k)).length
        if (start === 0 || shown >= want || (shown > 0 && buf.length >= MAX_SCAN)) {
          const at = start + first
          return { items: view(items), before: at > 0 ? at : null, end: start + last }
        }
      }
      step *= 2
    }
  } finally {
    await fh.close()
  }
}

/** Sends the newest page, then what is appended, and one older page for each `older()`. */
export function followPaged(
  path: string,
  want: number,
  send: (msg: TranscriptPage | TranscriptItem[]) => void,
  parser: () => LineParser = () => claudeParser(),
  view: View = light
): { older: (before: number) => void; stop: () => void } {
  let stopped = false
  let unfollow = (): void => {}
  let queue = Promise.resolve()
  const page = async (before: number | null): Promise<void> => {
    if (stopped) return
    const p = await readPage(path, want, before, parser, view)
    if (stopped) return
    send({ t: 'page', items: p.items, before: p.before, older: before != null })
    if (before == null)
      unfollow = follow(
        path,
        (items) => {
          const shown = view(items)
          if (shown.length) send(shown)
        },
        { from: p.end, parser: parser() }
      )
  }
  const run = (before: number | null): void => {
    queue = queue.then(() => page(before)).catch(() => {
      // An unreadable file must not leave the client waiting for its page.
      if (!stopped) send({ t: 'page', items: [], before: null, older: before != null })
    })
  }
  run(null)
  return {
    older: run,
    stop: () => {
      stopped = true
      unfollow()
    }
  }
}

/** The page size a socket asks for with `?page=`; null for a client that wants the whole transcript. */
export function pageSize(url: URL): number | null {
  const n = Number(url.searchParams.get('page'))
  return Number.isFinite(n) && n > 0 ? Math.min(400, Math.max(20, Math.round(n))) : null
}

/** The cursor in a client's `{"t":"older","before":n}`; null for anything else. */
export function olderRequest(raw: string): number | null {
  try {
    const m = JSON.parse(raw) as { t?: unknown; before?: unknown }
    return m.t === 'older' && Number.isSafeInteger(m.before) && (m.before as number) > 0 ? (m.before as number) : null
  } catch {
    return null
  }
}
