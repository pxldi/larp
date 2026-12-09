// Reviews live in wusel's state folder, one file per session (`<dir>/<session>.json`), never in the repository.
// Two processes write them: main for the panel, and a session's wusel MCP server (review_reply, review_show).
// A lock file next to the session's file keeps their read-change-write turns apart, and main watches the folder
// to tell the panel. The folder is passed in, so tests never touch the real state folder. It uses node:fs, so
// the renderer must not import it.
import { watch } from 'node:fs'
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { KINDS, mergeReview, migrateReview, type Review, STATUSES } from './review.mts'

/** How long a lock file may sit before it counts as left behind by a crash, ms. */
const LOCK_STALE = 5000

const SESSION = /^[\w.-]{1,200}$/

/** Whether a value from the renderer looks like a review of that session; anything else is not stored. */
export function validReview(r: unknown): r is Review {
  const x = r as Review
  return (
    !!x &&
    x.v === 1 &&
    typeof x.id === 'string' &&
    /^rv-[0-9a-f]{4}$/.test(x.id) &&
    typeof x.session === 'string' &&
    SESSION.test(x.session) &&
    (x.vcs === 'git' || x.vcs === 'hg') &&
    typeof x.root === 'string' &&
    !!x.range &&
    typeof x.range.from === 'string' &&
    Array.isArray(x.comments) &&
    x.comments.every((c) => Number.isInteger(c?.n) && typeof c.path === 'string' && typeof c.body === 'string' && KINDS.includes(c.kind) && STATUSES.includes(c.status) && Array.isArray(c.lines) && (c.replies === undefined || Array.isArray(c.replies))) &&
    !!x.viewed &&
    typeof x.viewed === 'object'
  )
}

export class ReviewStore {
  /** One write at a time per session, in order. */
  private queue = new Map<string, Promise<unknown>>()

  private dir: string

  constructor(dir: string) {
    this.dir = dir
  }

  private file(session: string): string {
    if (!SESSION.test(session)) throw new Error('Bad session id')
    return join(this.dir, `${session}.json`)
  }

  /** The file's entries as stored, and the ones this version reads, migrated. */
  private async read(session: string): Promise<{ raw: unknown[]; list: Review[] }> {
    try {
      const raw = (JSON.parse(await readFile(this.file(session), 'utf8')) as { reviews?: unknown[] }).reviews ?? []
      const list = raw.map(migrateReview).filter((r): r is Review => validReview(r))
      return { raw, list: list.sort((a, b) => b.updated - a.updated) }
    } catch {
      return { raw: [], list: [] }
    }
  }

  /** The session's reviews, newest first. */
  async list(session: string): Promise<Review[]> {
    return (await this.read(session)).list
  }

  /** Holds the session's lock file while `f` runs: the other process waits its turn. */
  private async locked<T>(session: string, f: () => Promise<T>): Promise<T> {
    await mkdir(this.dir, { recursive: true })
    const lock = `${this.file(session)}.lock`
    for (let i = 0; ; i++) {
      const h = await open(lock, 'wx').catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'EEXIST') throw e
        return null
      })
      if (h) {
        await h.close()
        break
      }
      const st = await stat(lock).catch(() => null)
      if (st && Date.now() - st.mtimeMs > LOCK_STALE) await unlink(lock).catch(() => {})
      else if (i > 400) throw new Error('The review file is locked')
      else await new Promise((r) => setTimeout(r, 10 + Math.random() * 15))
    }
    try {
      return await f()
    } finally {
      await unlink(lock).catch(() => {})
    }
  }

  private change(session: string, f: (list: Review[]) => Review[]): Promise<void> {
    const prev = this.queue.get(session) ?? Promise.resolve()
    const next = prev.then(() => this.locked(session, async () => {
      const cur = await this.read(session)
      // Entries this version cannot read (a newer build's) are written back as they were, never dropped.
      const known = new Set(cur.list.map((r) => r.id))
      const kept = cur.raw.filter((x) => !known.has((x as Review)?.id) && !!x && typeof x === 'object')
      const mine = f(cur.list)
      const list = [...mine, ...(kept as Review[]).filter((x) => !mine.some((r) => r.id === x.id))]
      await mkdir(this.dir, { recursive: true })
      // Written next to it and renamed, so a crash never leaves half a file.
      const tmp = `${this.file(session)}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify({ v: 1, reviews: list }))
      await rename(tmp, this.file(session))
    }))
    this.queue.set(
      session,
      next.catch(() => {})
    )
    return next
  }

  /** Stores the panel's copy of a review, laid over the stored one (mergeReview): a reply written meanwhile stays. */
  put(review: Review): Promise<void> {
    if (!validReview(review)) return Promise.reject(new Error('Not a review'))
    return this.change(review.session, (list) => [mergeReview(list.find((r) => r.id === review.id), review), ...list.filter((r) => r.id !== review.id)])
  }

  /**
   * Changes one review as it is stored now: `which` names it by id or finds it, `f` gets it (undefined when
   * there is none) and returns it changed, or undefined to leave the file alone. Resolves to what `f` returned;
   * an error `f` throws comes back with nothing written.
   */
  async update(
    session: string,
    which: string | ((r: Review) => boolean),
    f: (r: Review | undefined, list: Review[]) => Review | undefined
  ): Promise<Review | undefined> {
    let out: Review | undefined
    let err: Error | null = null
    await this.change(session, (list) => {
      const cur = list.find((r) => (typeof which === 'string' ? r.id === which : which(r)))
      try {
        out = f(cur, list)
      } catch (e) {
        err = e as Error
      }
      if (err || !out) return list
      if (!validReview(out)) {
        err = new Error('Not a review')
        return list
      }
      const id = out.id
      return [out, ...list.filter((r) => r.id !== id && r.id !== cur?.id)]
    })
    if (err) throw err
    return out
  }

  /**
   * Calls `f` with the session whose reviews changed on disk, whichever process wrote them. A burst of events
   * for one file comes as one call. Returns the stop function.
   */
  watch(f: (session: string) => void, wait = 60): () => void {
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    let w: ReturnType<typeof watch> | null = null
    let stopped = false
    void mkdir(this.dir, { recursive: true }).then(() => {
      if (stopped) return
      w = watch(this.dir, (_e, name) => {
        const m = typeof name === 'string' ? name.match(/^([\w.-]{1,200})\.json$/) : null
        if (!m) return
        clearTimeout(timers.get(m[1]))
        timers.set(
          m[1],
          setTimeout(() => {
            timers.delete(m[1])
            f(m[1])
          }, wait)
        )
      })
      w.on('error', () => {})
    })
    return () => {
      stopped = true
      w?.close()
      for (const t of timers.values()) clearTimeout(t)
    }
  }

  remove(session: string, id: string): Promise<void> {
    return this.change(session, (list) => list.filter((r) => r.id !== id))
  }
}
