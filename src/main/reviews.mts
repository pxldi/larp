// Reviews live in wusel's state folder, one file per session (`<dir>/<session>.json`), never in the repository.
// Main writes them for the panel; the folder is passed in, so tests never touch the real state folder.
// No electron import, so node --test loads it.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { KINDS, migrateReview, type Review, STATUSES } from '../../shared/review.mts'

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
    x.comments.every((c) => Number.isInteger(c?.n) && typeof c.path === 'string' && typeof c.body === 'string' && KINDS.includes(c.kind) && STATUSES.includes(c.status) && Array.isArray(c.lines)) &&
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

  private change(session: string, f: (list: Review[]) => Review[]): Promise<void> {
    const prev = this.queue.get(session) ?? Promise.resolve()
    const next = prev.then(async () => {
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
    })
    this.queue.set(
      session,
      next.catch(() => {})
    )
    return next
  }

  put(review: Review): Promise<void> {
    if (!validReview(review)) return Promise.reject(new Error('Not a review'))
    return this.change(review.session, (list) => [review, ...list.filter((r) => r.id !== review.id)])
  }

  remove(session: string, id: string): Promise<void> {
    return this.change(session, (list) => list.filter((r) => r.id !== id))
  }
}
