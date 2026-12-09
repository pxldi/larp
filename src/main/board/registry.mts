// The trackers wusel shows, side by side: each with its own last board, its own fetch in flight and its own
// cache file, so one that fails or hangs never holds up another. No Electron in here (node --test runs it).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Activity, Issue, Snapshot, Tracker, TrackerInfo } from '../../../shared/board.ts'
import { prefixesIn, routeKey } from '../../../shared/keys.mts'

export interface RegistryEvents {
  snapshot(tracker: string, s: Snapshot): void
  refreshing(tracker: string, busy: boolean): void
  /** What others did on my tickets since the previous board (new cards, comments, status changes). */
  activity(tracker: string, events: Activity[]): void
}

interface Entry {
  tracker: Tracker
  last: Snapshot | null
  inflight: Promise<Snapshot> | null
  stopWatch: (() => void) | null
}

/** Caches from older versions lack fields that came later. */
function upgrade(s: Snapshot, id: string): Snapshot {
  for (const i of [...s.issues, ...(s.subtasks ?? [])]) {
    i.inSprint ??= true
    i.subtask ??= false
    i.mine ??= true
    i.assignee ??= null
    i.typeIcon ??= null
    i.priorityIcon ??= null
    i.avatar ??= null
  }
  return { ...s, tracker: id, subtasks: s.subtasks ?? [], icons: s.icons ?? {} }
}

export class TrackerRegistry {
  #entries = new Map<string, Entry>()
  #cacheDir: string | null
  #writes = new Map<string, Promise<void>>()
  #events: RegistryEvents

  /** `cacheDir`: where each tracker's last board is kept as `<id>.json`; null keeps nothing. */
  constructor(opts: { cacheDir: string | null; events: RegistryEvents }) {
    this.#cacheDir = opts.cacheDir
    this.#events = opts.events
  }

  /** Register a tracker; its cached board is there at once, before the first fetch. */
  async add(t: Tracker): Promise<void> {
    if (this.#entries.has(t.id)) throw new Error(`Two trackers have the id "${t.id}"`)
    const e: Entry = { tracker: t, last: await this.#readCache(t.id), inflight: null, stopWatch: null }
    this.#entries.set(t.id, e)
    if (t.watch) e.stopWatch = t.watch(() => void this.refresh(t.id).catch(() => {}))
  }

  /** Stop and forget a tracker (removed in the settings); its cached board stays on disk. */
  remove(id: string): void {
    const e = this.#entries.get(id)
    if (!e) return
    e.stopWatch?.()
    this.#entries.delete(id)
  }

  ids(): string[] {
    return [...this.#entries.keys()]
  }

  get(id: string): Tracker {
    const e = this.#entries.get(id)
    if (!e) throw new Error(`Unknown tracker "${id}"`)
    return e.tracker
  }

  last(id: string): Snapshot | null {
    return this.#entries.get(id)?.last ?? null
  }

  /** The trackers for the renderer; prefixes are the configured ones plus those seen on the board. */
  info(): TrackerInfo[] {
    return [...this.#entries.values()].map(({ tracker: t, last }) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      site: t.site,
      prefixes: [...new Set([...t.prefixes, ...(last ? prefixesIn([...last.issues, ...last.subtasks]) : [])])],
      issueUrl: t.issueUrl,
      capabilities: { ...t.capabilities }
    }))
  }

  /** The tracker a key belongs to by its prefix, else null. */
  route(key: string): string | null {
    return routeKey(key, this.info())
  }

  /** Fetch a board; a fetch already running for that tracker is shared, not repeated. */
  refresh(id: string): Promise<Snapshot> {
    const e = this.#entries.get(id)
    if (!e) return Promise.reject(new Error(`Unknown tracker "${id}"`))
    if (e.inflight) return e.inflight
    this.#events.refreshing(id, true)
    e.inflight = (async () => {
      try {
        const prev = e.last
        const s: Snapshot = { ...(await e.tracker.snapshot()), tracker: id }
        e.last = s
        this.#events.snapshot(id, s)
        if (prev) void this.#activity(e, prev, s)
        await this.#writeCache(id, s)
        return s
      } finally {
        e.inflight = null
        this.#events.refreshing(id, false)
      }
    })()
    return e.inflight
  }

  /** Every board at once; one failing does not stop the others. */
  refreshAll(): Promise<PromiseSettledResult<Snapshot>[]> {
    return Promise.allSettled(this.ids().map((id) => this.refresh(id)))
  }

  /** A ticket came back changed (status, assignee): put it into the board and its cache. */
  /**
   * Put a ticket a write returned into the board. A status change or assignment does not move a
   * ticket between sprint and backlog, so the board's own inSprint wins over the tracker's guess.
   */
  update(id: string, issue: Issue): Issue {
    const e = this.#entries.get(id)
    if (!e?.last) return issue
    const old = [...e.last.issues, ...e.last.subtasks].find((i) => i.key === issue.key)
    const next = old ? { ...issue, inSprint: old.inSprint } : issue
    const swap = (i: Issue): Issue => (i.key === next.key ? next : i)
    e.last = { ...e.last, issues: e.last.issues.map(swap), subtasks: e.last.subtasks.map(swap) }
    void this.#writeCache(id, e.last)
    return next
  }

  addSubtask(id: string, issue: Issue): void {
    const e = this.#entries.get(id)
    if (!e?.last) return
    e.last = { ...e.last, subtasks: [...e.last.subtasks, issue] }
    void this.#writeCache(id, e.last)
  }

  /** The ticket by key from whichever board has it. */
  find(key: string): { tracker: string; issue: Issue } | null {
    for (const [id, e] of this.#entries) {
      const i = e.last && [...e.last.issues, ...e.last.subtasks].find((x) => x.key === key)
      if (i) return { tracker: id, issue: i }
    }
    return null
  }

  stop(): void {
    for (const e of this.#entries.values()) e.stopWatch?.()
  }

  /** Resolves once every cache write started so far has finished. */
  async flush(): Promise<void> {
    await Promise.all(this.#writes.values())
  }

  /** Compare two boards, ask the tracker what others did on the tickets that changed, and report it. */
  async #activity(e: Entry, prev: Snapshot, next: Snapshot): Promise<void> {
    try {
      const before = new Map([...prev.issues, ...prev.subtasks].map((i) => [i.key, i]))
      const fresh = next.issues.filter((i) => !before.has(i.key) && i.mine)
      const changed = [...next.issues, ...next.subtasks].filter((i) => {
        const b = before.get(i.key)
        return b && Date.parse(i.updated) > Date.parse(b.updated)
      })
      const lists = await Promise.all(
        changed.slice(0, 12).map((i) => e.tracker.activity(i.key, i.summary, before.get(i.key)!.updated).catch(() => []))
      )
      const events = [
        ...fresh.map(
          (i): Activity => ({ key: i.key, summary: i.summary, who: e.tracker.name, kind: 'new', text: 'New on your board', at: i.updated })
        ),
        ...lists.flat()
      ]
      if (events.length) this.#events.activity(e.tracker.id, events)
    } catch {
      /* activity is best effort */
    }
  }

  async #readCache(id: string): Promise<Snapshot | null> {
    if (!this.#cacheDir) return null
    try {
      return upgrade(JSON.parse(await readFile(join(this.#cacheDir, `${id}.json`), 'utf8')) as Snapshot, id)
    } catch {
      return null
    }
  }

  // Writes for one tracker run one after another and go through a temp file, so two quick updates
  // cannot interleave and a reader never sees half a file.
  #writeCache(id: string, s: Snapshot): Promise<void> {
    const dir = this.#cacheDir
    if (!dir) return Promise.resolve()
    const file = join(dir, `${id}.json`)
    const next = (this.#writes.get(id) ?? Promise.resolve()).then(async () => {
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(`${file}.tmp`, JSON.stringify(s))
        await rename(`${file}.tmp`, file)
      } catch {
        /* the cache only speeds up the next start */
      }
    })
    this.#writes.set(id, next)
    return next
  }
}
