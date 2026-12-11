// Send review, in main: a review goes into its session as one typed message, never while a prompt waits there
// (typed text would land in the prompt, and its Enter would pick an answer). Held reviews wait in a file next to
// the review store, so they survive an app restart, and go out once the session can take them. The comments
// count as sent only after the message went in. Uses node:fs, so the renderer must not import it.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { type HeldReview, type Review, reviewText, type SendResult } from './review.mts'

/** What the outbox needs to know of a session. */
export type OutboxSession = { running: boolean; archived?: boolean; ask?: unknown } | undefined

export interface OutboxDeps {
  /** The session as main knows it now; undefined when it is gone. */
  session(id: string): OutboxSession
  /** The review as stored now. */
  review(session: string, id: string): Promise<Review | undefined>
  /** Types the text into the session. Must refuse (throw) while a prompt waits there. */
  say(session: string, text: string): Promise<void>
  /** Marks comments `ns` of the review sent at `at`. */
  sent(session: string, review: string, ns: number[], at: number): Promise<void>
  /** The session's held reviews changed (one went out, came in, or was cancelled). */
  changed(session: string): void
  now?: () => number
}

/** Why a session cannot take a review now; null when it can. */
export function blocked(s: OutboxSession): 'prompt' | 'stopped' | 'gone' | null {
  if (!s) return 'gone'
  if (!s.running || s.archived) return 'stopped'
  return s.ask ? 'prompt' : null
}

export class ReviewOutbox {
  private items: HeldReview[] = []
  private busy = new Set<string>()
  private loaded: Promise<void>
  private file: string
  private deps: OutboxDeps

  constructor(file: string, deps: OutboxDeps) {
    this.file = file
    this.deps = deps
    this.loaded = readFile(file, 'utf8').then(
      (t) => {
        const raw = (JSON.parse(t) as { held?: HeldReview[] }).held
        if (Array.isArray(raw)) this.items = raw.filter((h) => typeof h?.session === 'string' && typeof h.review === 'string' && Array.isArray(h.ns))
      },
      () => {}
    )
  }

  /** Done reading the file. */
  ready(): Promise<void> {
    return this.loaded
  }

  async held(session: string): Promise<HeldReview[]> {
    await this.loaded
    return this.items.filter((h) => h.session === session)
  }

  /** Send a review now when the session can take it, else hold it. A newer send of the same review replaces one held. */
  async send(req: Omit<HeldReview, 'at'>): Promise<SendResult> {
    await this.loaded
    const h: HeldReview = { ...req, at: (this.deps.now ?? Date.now)() }
    const why = blocked(this.deps.session(h.session))
    if (why === 'gone') throw new Error('Unknown session')
    this.items = [...this.items.filter((x) => !(x.session === h.session && x.review === h.review)), h]
    await this.save()
    if (!why) {
      const at = await this.deliver(h.session)
      if (at != null) return { state: 'sent', at }
    }
    this.deps.changed(h.session)
    return { state: 'held', why: blocked(this.deps.session(h.session)) === 'stopped' ? 'stopped' : 'prompt' }
  }

  async cancel(session: string, review: string): Promise<HeldReview | null> {
    await this.loaded
    const h = this.items.find((x) => x.session === session && x.review === review) ?? null
    if (!h) return null
    this.items = this.items.filter((x) => x !== h)
    await this.save()
    this.deps.changed(session)
    return h
  }

  /**
   * Types the session's held reviews in, oldest first, while it can take them. Called whenever the session
   * changes (its prompt went, it runs again). Resolves to the time the last one went in, or null for none.
   */
  async deliver(session: string): Promise<number | null> {
    await this.loaded
    if (this.busy.has(session)) return null
    this.busy.add(session)
    let last: number | null = null
    try {
      for (;;) {
        const h = this.items.find((x) => x.session === session)
        if (!h) break
        const why = blocked(this.deps.session(session))
        if (why === 'gone') {
          this.items = this.items.filter((x) => x.session !== session)
          await this.save()
          break
        }
        if (why) break
        const r = await this.deps.review(session, h.review)
        const text = r ? reviewText(r, h.ns, { followUp: h.followUp, now: h.now, note: h.note }) : null
        if (text) {
          try {
            await this.deps.say(session, text)
          } catch {
            // Refused (a prompt came up just now) or the session went: it waits for the next change.
            break
          }
        }
        const at = (this.deps.now ?? Date.now)()
        this.items = this.items.filter((x) => x !== h)
        await this.save()
        if (text) {
          await this.deps.sent(session, h.review, h.ns, at).catch(() => {})
          last = at
        }
        this.deps.changed(session)
      }
    } finally {
      this.busy.delete(session)
    }
    return last
  }

  /** Every session with something held: main calls deliver for each once it knows the sessions. */
  sessions(): string[] {
    return [...new Set(this.items.map((h) => h.session))]
  }

  private saving: Promise<void> = Promise.resolve()

  /** Writes the list as it is now, after any write still running: one temp file, renamed into place. */
  private save(): Promise<void> {
    const write = async (): Promise<void> => {
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify({ v: 1, held: this.items }))
      await rename(tmp, this.file)
    }
    this.saving = this.saving.then(write, write)
    return this.saving
  }
}
