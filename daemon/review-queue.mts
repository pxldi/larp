// The review queue's daemon side (shared/review-queue.mts): it watches every session through the daemon's events,
// puts one whose turn ended with work to look at into the queue, keeps the user's decisions with their undo, types a
// "needs work" comment into the session once it can take it, and builds the end-of-day report. It works with the
// manager off; with the manager on, the manager hears of new cards and writes the report's summary in one turn.
// Only the app decides on a card: every route that changes something answers 403 to a session (the manager too).
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DaemonEvent, Session, TranscriptItem } from '../shared/protocol.ts'
import type { ManagerEvent } from '../shared/manager.mts'
import { type DailyPlanItem, localDay } from '../shared/daily.mts'
import { shortId } from '../shared/session-tools.mts'
import { rootParent } from '../shared/review.mts'
import { adapterOf, findRepo, UNTRACKED_MAX } from '../shared/vcs.mts'
import {
  DECISIONS_MAX,
  type Evening,
  eveningAsk,
  eveningData,
  entryOf,
  type Footprint,
  footKey,
  headOf,
  leaves,
  NOTE_MAX,
  parseEvening,
  parseReviewSettings,
  patchReviewSettings,
  prKey,
  queueOrder,
  type ReviewAction,
  type ReviewDecision,
  type ReviewItem,
  type ReviewSettings,
  type ReviewStats,
  reviewable,
  reviewEventText,
  settled,
  summaryDue,
  trimSummary,
  undoable,
  workIn
} from '../shared/review-queue.mts'
import type { Sessions } from './sessions.mts'
import { STATE } from './state.mts'

export const REVIEW_DIR = join(STATE, 'review')
/** The wait after a turn ends before the queue looks: the reply lands in the transcript, the PR lookup runs. */
const CHECK_MS = 1500
/** A comment longer than this is not typed into a session. */
export const AGAIN_MAX = 4000
/** How long the end-of-day summary may take before the report stops waiting for it. */
const ASK_MS = 10 * 60_000

/** What the queue needs of the manager; all of it optional, so the queue works with the manager off. */
export interface ReviewManager {
  on(): boolean
  /** A card came in: an event for its next batch. */
  hear(events: ManagerEvent[]): void
  /** One turn: typed at its next free turn, the reply handed back once. False when it cannot be asked. */
  ask(text: string, done: (reply: string, at: string) => void): boolean
  soul(): boolean
}

export interface ReviewOptions {
  dir?: string
  clock?: () => number
  checkMs?: number
  settings: () => Promise<ReviewSettings>
  saveSettings: (s: ReviewSettings) => Promise<void>
  /** How a session's work looks now (tests give their own). */
  footprint?: (s: Session, edits: number, since: string | null) => Promise<Footprint>
  manager?: ReviewManager
  /** Today's spend from the transcripts (an estimate at API prices). */
  costsToday?: () => Promise<{ usd: number; tokens: number } | null>
}

type Host = Pick<Sessions, 'list' | 'find' | 'say' | 'menuOnScreen' | 'rename' | 'resume' | 'cancelSelfArchive' | 'refreshGit' | 'cli'>
type Http = { code: number; data: unknown }

/** Per session: the footprint last decided on, whether it ran a tool that may change things since, its edits, what the last look saw. */
interface Track {
  base: string | null
  worked: boolean
  edits: number
  checked: string | null
  /** A helper: when its lead's mark_verified was last seen. */
  verified?: string | null
}
interface State {
  items: ReviewItem[]
  decisions: ReviewDecision[]
  track: Record<string, Track>
  /** "Needs work" comments waiting for the session to take them: one per session. */
  held: Record<string, { text: string; decision: string }>
}
const EMPTY: State = { items: [], decisions: [], track: {}, held: {} }

const nameOf = (s: Pick<Session, 'key' | 'name'>): string => s.key ?? s.name

// ---- The work of a session as LARP can see it: no model, git or hg read-only, with a timeout

function gitOut(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((ok) =>
    execFile(
      'git',
      ['-c', 'core.quotePath=false', ...args],
      { cwd, timeout: 10_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } },
      (err, out) => ok(err ? null : out)
    )
  )
}

/** `git diff --numstat` lines as stats: a binary file counts as a file with no lines. */
export function numstat(out: string): ReviewStats {
  const st = { files: 0, added: 0, removed: 0 }
  for (const l of out.split('\n')) {
    const m = l.match(/^(\d+|-)\t(\d+|-)\t/)
    if (!m) continue
    st.files++
    st.added += m[1] === '-' ? 0 : Number(m[1])
    st.removed += m[2] === '-' ? 0 : Number(m[2])
  }
  return st
}

/**
 * The diff of the session's folder against the point its branch left the base branch, untracked files as added. A
 * session that works on the base branch itself (no remote to compare with) is diffed against `since`, the commit it
 * was on when LARP last took its measure, so its own commits count.
 */
export async function footprint(s: Session, edits: number, since: string | null = null): Promise<Footprint> {
  const dir = s.cwd && existsSync(s.cwd) ? s.cwd : s.dir
  const rest = { pr: prKey(s.pr), result: s.results?.at(-1)?.id ?? null, edits }
  const r = existsSync(dir) ? await findRepo(dir).catch(() => null) : null
  if (!r) return { stats: null, head: null, ...rest }
  const a = adapterOf(r)
  const head = await a.head(r).catch(() => null)
  const base = await a.base(r).catch(() => null)
  const onBase = !!head && base?.node === head && !!since && since !== head
  const from = onBase ? since : (base?.node ?? head ?? rootParent(r.vcs))
  if (r.vcs === 'hg') {
    const d = await a.diff(r, from, null).catch(() => null)
    if (!d) return { stats: null, head, ...rest }
    return { stats: { files: d.files.length + d.more, added: d.files.reduce((n, f) => n + f.added, 0), removed: d.files.reduce((n, f) => n + f.removed, 0) }, head, ...rest }
  }
  const out = await gitOut(r.dir, ['diff', '--numstat', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--relative', from, '--', '.'])
  if (out == null) return { stats: null, head, ...rest }
  const st = numstat(out)
  const untracked = ((await gitOut(r.dir, ['ls-files', '--others', '--exclude-standard', '-z'])) ?? '').split('\0').filter(Boolean)
  st.files += untracked.length
  for (const p of untracked.slice(0, UNTRACKED_MAX)) {
    const f = join(r.dir, p)
    const size = (await stat(f).catch(() => null))?.size ?? Infinity
    if (size > 1_000_000) continue
    const text = await readFile(f, 'utf8').catch(() => '')
    if (text.includes('\0')) continue
    st.added += text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0
  }
  return { stats: st, head, ...rest }
}

export class ReviewQueue {
  private readonly host: Host
  private readonly emit: (e: DaemonEvent) => void
  private readonly opts: ReviewOptions
  private readonly now: () => number
  readonly dir: string
  private st: State = structuredClone(EMPTY)
  /** Transcript items older than the daemon are history: they say nothing about work since. */
  private readonly since: number
  private timers = new Map<string, NodeJS.Timeout>()
  private saving: Promise<void> = Promise.resolve()
  private saveQueued = false
  private evening: Evening | null = null
  /** When the summary was asked; a reply that never comes is given up after ASK_MS. */
  private eveningAskedAt = 0

  constructor(host: Host, emit: (e: DaemonEvent) => void, opts: ReviewOptions) {
    this.host = host
    this.emit = emit
    this.opts = opts
    this.now = opts.clock ?? Date.now
    this.dir = opts.dir ?? REVIEW_DIR
    this.since = this.now() - 5_000
  }

  private get file(): string {
    return join(this.dir, 'queue.json')
  }

  async load(): Promise<void> {
    const raw = await readFile(this.file, 'utf8').catch(() => null)
    if (raw) {
      try {
        const v = JSON.parse(raw) as Partial<State>
        this.st = { items: Array.isArray(v.items) ? v.items : [], decisions: Array.isArray(v.decisions) ? v.decisions : [], track: v.track && typeof v.track === 'object' ? v.track : {}, held: v.held && typeof v.held === 'object' ? v.held : {} }
      } catch (e) {
        const aside = `${this.file}.broken-${Date.now()}`
        await rename(this.file, aside).catch(() => {})
        console.error(`larp: ${this.file} could not be read (${(e as Error).message}); kept as ${aside}`)
      }
    }
    // Sessions removed while the daemon was down.
    const ids = new Set(this.host.list().map((s) => s.id))
    this.st.items = this.st.items.filter((i) => ids.has(i.session))
    for (const id of Object.keys(this.st.track)) if (!ids.has(id)) delete this.st.track[id]
    for (const id of Object.keys(this.st.held)) if (!ids.has(id)) delete this.st.held[id]
  }

  /** Saved whole to a temporary file and renamed over the old one, one write at a time. */
  private save(): void {
    if (this.saveQueued) return
    this.saveQueued = true
    this.saving = this.saving
      .then(async () => {
        this.saveQueued = false
        await mkdir(this.dir, { recursive: true })
        const tmp = `${this.file}.tmp-${process.pid}`
        await writeFile(tmp, JSON.stringify(this.st, null, 2))
        await rename(tmp, this.file)
      })
      .catch((e: Error) => console.error(`larp: review queue: ${e.message}`))
  }

  /** Written to disk (tests). */
  flushed(): Promise<void> {
    return this.saving
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }

  items(): ReviewItem[] {
    return queueOrder(this.st.items)
  }

  decisions(): ReviewDecision[] {
    return this.st.decisions
  }

  held(id: string): string | null {
    return this.st.held[id]?.text ?? null
  }

  private changed(): void {
    this.save()
    this.emit({ type: 'review-queue', items: this.items(), decisions: this.st.decisions.slice(-20) })
  }

  private track(id: string): Track {
    return (this.st.track[id] ??= { base: null, worked: false, edits: 0, checked: null })
  }

  // ---- Events

  /** Every event the apps hear comes here too. */
  observe(e: DaemonEvent): void {
    if (e.type === 'removed') {
      const had = this.st.items.some((i) => i.session === e.id) || e.id in this.st.held
      this.st.items = this.st.items.filter((i) => i.session !== e.id)
      delete this.st.track[e.id]
      delete this.st.held[e.id]
      if (had) this.changed()
      else this.save()
      return
    }
    if (e.type !== 'session') return
    const s = e.session
    if (s.parent && !s.manager) return this.helper(s)
    if (!reviewable(s)) return
    const queued = this.st.items.some((i) => i.session === s.id)
    if (queued && leaves(s)) {
      this.st.items = this.st.items.filter((i) => i.session !== s.id)
      this.changed()
    }
    if (s.running && s.status === 'working') {
      const t = this.st.track[s.id]
      // The first turn LARP sees of it: what is there now was there before it worked, and is not its work.
      if (!t) {
        this.track(s.id)
        void this.baseline(s)
      } else if (!s.wake) t.checked = null
    }
    if (this.st.held[s.id]) this.deliver(s)
    if (settled(s)) this.soon(s)
  }

  /**
   * A helper comes in only when its lead marks it done (mark_verified), with the lead's evidence as its summary. Its
   * lead archiving it afterwards keeps the card; the user archiving it, or its next turn, takes it away.
   */
  private helper(s: Session): void {
    const item = this.st.items.find((i) => i.session === s.id)
    if (item) {
      if (!s.archived && leaves(s)) {
        this.st.items = this.st.items.filter((i) => i !== item)
        this.changed()
      }
      return
    }
    const at = s.verified?.at
    if (!at || this.st.track[s.id]?.verified === at) return
    this.track(s.id).verified = at
    void this.foot(s).then((f) => {
      if (this.st.items.some((i) => i.session === s.id) || !this.host.find(s.id)) return
      const entry: ReviewItem = { session: s.id, at: new Date(this.now()).toISOString(), why: 'verified', stats: f?.stats ?? null, summary: trimSummary(s.verified?.evidence), note: null, foot: f ? footKey(f) : at }
      this.st.items.push(entry)
      this.changed()
      const m = this.opts.manager
      if (m?.on()) m.hear([{ id: s.id, k: 'review', at: this.now(), text: reviewEventText(entry, s) }])
    })
  }

  /** New transcript items of a running session: did it run a tool that may change things, how many edits. */
  itemsOf(s: Session, items: TranscriptItem[]): void {
    if (!reviewable(s)) return
    const w = workIn(items, this.since)
    if (!w.worked && !w.edits) return
    const t = this.track(s.id)
    if (w.worked) t.worked = true
    t.edits += w.edits
  }

  private async baseline(s: Session): Promise<void> {
    const f = await this.foot(s)
    const t = this.track(s.id)
    if (t.base == null && f) t.base = footKey(f)
    this.save()
  }

  private foot(s: Session): Promise<Footprint | null> {
    const t = this.track(s.id)
    return (this.opts.footprint ?? footprint)(s, t.edits, headOf(t.base)).catch(() => null)
  }

  /** One look per session a moment after its turn ended; more events in the meantime share it. */
  private soon(s: Session): void {
    if (this.timers.has(s.id)) return
    const t = setTimeout(() => {
      this.timers.delete(s.id)
      void this.check(s.id).catch((e: Error) => console.error(`larp: review queue: ${e.message}`))
    }, this.opts.checkMs ?? CHECK_MS)
    t.unref()
    this.timers.set(s.id, t)
  }

  /** The entry rule (shared/review-queue.mts entryOf) on a settled session; a queued one gets its stats updated. */
  async check(id: string): Promise<void> {
    const s = this.host.find(id)
    if (!s || !settled(s) || this.st.held[id]) return
    const f = await this.foot(s)
    if (!f || !settled(s)) return
    const key = footKey(f)
    const t = this.track(id)
    const item = this.st.items.find((i) => i.session === id)
    if (item) {
      // More work while it waited (a wake turn, or it went on after the comment): the card shows it as it is now.
      if (item.foot !== key) {
        const reply = await this.host.cli(s).lastReply(s, 1500).catch(() => null)
        item.foot = key
        item.stats = f.stats
        item.summary = trimSummary(reply?.text ?? s.last?.text) ?? item.summary
        this.changed()
      }
      return
    }
    // archive_self comes last in a turn, after the look at its work: that look must not stop this one.
    if (t.checked === key && !s.archiveAfterTurn && !s.archivedBySelf) return
    t.checked = key
    const why = entryOf({ s, foot: f, base: t.base, worked: t.worked, queued: false })
    if (!why) return this.save()
    const reply = await this.host.cli(s).lastReply(s, 1500).catch(() => null)
    if (this.st.items.some((i) => i.session === id)) return
    const entry: ReviewItem = { session: id, at: new Date(this.now()).toISOString(), why, stats: f.stats, summary: trimSummary(reply?.text ?? s.last?.text), note: null, foot: key }
    this.st.items.push(entry)
    this.changed()
    const m = this.opts.manager
    if (m?.on()) m.hear([{ id, k: 'review', at: this.now(), text: reviewEventText(entry, s) }])
  }

  // ---- Decisions (the app only)

  private log(d: Omit<ReviewDecision, 'id' | 'at'>): ReviewDecision {
    const entry: ReviewDecision = { id: shortId('d'), at: new Date(this.now()).toISOString(), ...d }
    this.st.decisions.push(entry)
    if (this.st.decisions.length > DECISIONS_MAX) this.st.decisions.splice(0, this.st.decisions.length - DECISIONS_MAX)
    return entry
  }

  private take(s: Session): ReviewItem {
    const item = this.st.items.find((i) => i.session === s.id)
    if (!item) throw new Error(`${nameOf(s)} is not in the review queue`)
    this.st.items = this.st.items.filter((i) => i !== item)
    return item
  }

  /**
   * Accept: the work is fine. It archives the session when the setting says so; main moves a linked ticket. It never
   * merges or pushes anything.
   */
  async accept(s: Session): Promise<{ decision: ReviewDecision; columns: Record<string, string> }> {
    const settings = await this.opts.settings()
    const item = this.take(s)
    const t = this.track(s.id)
    const base = t.base
    t.base = item.foot
    t.worked = false
    t.checked = item.foot
    const wasRunning = s.running
    const archive = settings.archive && !s.archived
    const d = this.log({ session: s.id, name: s.name, key: s.key ?? null, action: 'accept', item, base, archived: archive, wasRunning })
    if (archive) this.host.rename(s, undefined, undefined, true)
    this.changed()
    return { decision: d, columns: s.key ? settings.columns : {} }
  }

  /** Discard: stop and archive it. Its branch and worktree stay; nothing is deleted. */
  discard(s: Session): ReviewDecision {
    const item = this.take(s)
    const t = this.track(s.id)
    const base = t.base
    t.base = item.foot
    t.worked = false
    t.checked = item.foot
    const wasRunning = s.running
    const archive = !s.archived
    const d = this.log({ session: s.id, name: s.name, key: s.key ?? null, action: 'discard', item, base, archived: archive, wasRunning })
    if (archive) this.host.rename(s, undefined, undefined, true)
    this.changed()
    return d
  }

  /**
   * Needs work: the comment goes into the session as a message, once. While a prompt or menu is up it waits (its
   * Enter would pick an answer) and goes in when the session can take it. The card leaves until the next turn ends.
   */
  async again(s: Session, text: string): Promise<ReviewDecision> {
    const words = text.trim()
    if (!words) throw new Error('text missing: what should change')
    if (words.length > AGAIN_MAX) throw new Error(`text: at most ${AGAIN_MAX} characters`)
    const item = this.take(s)
    const t = this.track(s.id)
    t.checked = item.foot
    const d = this.log({ session: s.id, name: s.name, key: s.key ?? null, action: 'again', text: words, held: true, item, base: t.base, archived: false, wasRunning: s.running })
    this.st.held[s.id] = { text: words, decision: d.id }
    this.changed()
    if (s.archived) this.host.rename(s, undefined, undefined, false)
    this.host.cancelSelfArchive(s)
    if (!s.running) await this.host.resume(s)
    this.deliver(s)
    return d
  }

  /** Type a held comment in when the session sits at its prompt with nothing asked; cleared before the write, so it goes once. */
  private deliver(s: Session): void {
    const h = this.st.held[s.id]
    if (!h || !s.running || s.archived || s.ask || s.status === 'working' || this.host.menuOnScreen(s)) return
    delete this.st.held[s.id]
    const d = this.st.decisions.find((x) => x.id === h.decision)
    if (d) d.held = false
    this.changed()
    this.host.say(s, h.text, { unlessAsking: true })
  }

  /** Undo: the card comes back; an archive by the decision is taken back (and the session resumed if it ran). */
  async undo(id: string): Promise<ReviewDecision> {
    const d = this.st.decisions.find((x) => x.id === id)
    if (!d) throw new Error('no such decision')
    if (!undoable(d)) throw new Error(d.undone ? 'taken back already' : 'the message went into the session already; it cannot be taken back')
    const s = this.host.find(d.session)
    if (!s) throw new Error('that session is gone')
    if (d.action === 'again') delete this.st.held[s.id]
    const t = this.track(s.id)
    if (d.action !== 'again') {
      t.base = d.base
      t.worked = true
    }
    t.checked = d.item.foot
    if (!this.st.items.some((i) => i.session === s.id)) this.st.items.push(d.item)
    d.undone = new Date(this.now()).toISOString()
    if (d.held) d.held = false
    this.changed()
    if (d.archived && s.archived) {
      this.host.rename(s, undefined, undefined, false)
      // Its process may still be on its way out: resume waits for that.
      if (d.wasRunning) await this.host.resume(s)
    }
    return d
  }

  /** What main did with the ticket (Accept), kept for Undo and the report. */
  ticket(id: string, b: Record<string, unknown>): ReviewDecision {
    const d = this.st.decisions.find((x) => x.id === id)
    if (!d) throw new Error('no such decision')
    const tk = b.ticket as ReviewDecision['ticket']
    if (tk && typeof tk.key === 'string' && typeof tk.tracker === 'string' && tk.from?.statusId && tk.to?.statusId) d.ticket = tk
    if (typeof b.ticketNote === 'string') d.ticketNote = b.ticketNote.slice(0, 300)
    this.changed()
    return d
  }

  /** The manager's summary for a card (Auto level, the act tool): it shows instead of the reply's start. */
  note(s: Session, text: string): ReviewItem {
    const item = this.st.items.find((i) => i.session === s.id)
    if (!item) throw new Error(`${nameOf(s)} is not in the review queue`)
    const t = text.trim()
    if (!t) throw new Error('text missing: two or three lines for the card')
    item.note = { text: trimSummary(t, NOTE_MAX) ?? t.slice(0, NOTE_MAX), at: new Date(this.now()).toISOString() }
    this.changed()
    return item
  }

  // ---- The end-of-day report

  private eveningFile(day: string): string {
    return join(this.dir, 'evening', `${day}.json`)
  }

  private async saveEvening(e: Evening): Promise<void> {
    await mkdir(join(this.dir, 'evening'), { recursive: true })
    const tmp = `${this.eveningFile(e.day)}.tmp-${process.pid}`
    await writeFile(tmp, JSON.stringify(e, null, 2))
    await rename(tmp, this.eveningFile(e.day))
  }

  /**
   * Today's report. Its data is read fresh on every open (PRs looked up first, so a merge today shows); the summary
   * the manager wrote today stays, and without one the manager is asked once if it is on.
   */
  async eveningReport(tickets: Parameters<typeof eveningData>[0]['tickets'], refresh = false): Promise<Evening> {
    const day = localDay(this.now())
    if (this.evening?.day !== day) {
      this.evening = await readFile(this.eveningFile(day), 'utf8').then((x) => JSON.parse(x) as Evening, () => null)
    }
    if (this.evening?.summaryState === 'asked' && !this.asking()) this.evening.summaryState = 'none'
    const live = this.host.list().filter((s) => !s.manager && !s.archived && (s.pr?.state === 'open' || s.pr?.state === 'draft'))
    // gh is slow: at most a few seconds for all of them; what did not answer by then shows as it was.
    await Promise.race([Promise.all(live.map((s) => this.host.refreshGit(s).catch(() => {}))), new Promise((ok) => setTimeout(ok, refresh ? 15_000 : 6_000).unref())])
    const data = eveningData({ now: this.now(), sessions: this.host.list(), queue: this.st.items, decisions: this.st.decisions, tickets })
    const cost = await this.opts.costsToday?.().catch(() => null) ?? null
    const had = this.evening
    this.evening = { ...data, cost, summary: had?.summary ?? null, summaryState: had?.summaryState ?? 'none' }
    this.askSummary(false)
    await this.saveEvening(this.evening)
    return this.evening
  }

  private asking(): boolean {
    return !!this.eveningAskedAt && this.now() - this.eveningAskedAt < ASK_MS
  }

  eveningNow(): Evening | null {
    if (this.evening?.summaryState === 'asked' && !this.asking()) this.evening.summaryState = 'none'
    return this.evening
  }

  /** Regenerate: the summary again, one more turn. */
  async eveningSummary(): Promise<Evening> {
    const e = this.evening?.day === localDay(this.now()) ? this.evening : await this.eveningReport([])
    this.askSummary(true)
    await this.saveEvening(e!)
    return e!
  }

  private askSummary(force: boolean): void {
    const e = this.evening
    if (!e) return
    const m = this.opts.manager
    const on = !!m?.on()
    if (!on) {
      if (!e.summary) e.summaryState = 'off'
      return
    }
    if (e.summaryState === 'off') e.summaryState = 'none'
    if (!summaryDue({ on, summary: e.summary, asked: this.asking(), force })) return
    const day = e.day
    const asked = m!.ask(eveningAsk(e, m!.soul()), (reply, at) => {
      this.eveningAskedAt = 0
      const cur = this.evening
      if (!cur || cur.day !== day) return
      cur.summary = parseEvening(reply, at)
      cur.summaryState = 'none'
      void this.saveEvening(cur).catch((err: Error) => console.error(`larp: review queue: evening: ${err.message}`))
    })
    if (!asked) return
    this.eveningAskedAt = this.now()
    e.summaryState = 'asked'
  }

  /**
   * The priorities of the last report before `today` that has them (Friday's on Monday), at most a week back, for
   * the Daily plan.
   */
  async priorities(today: string): Promise<DailyPlanItem[]> {
    const week = localDay(Date.parse(`${today}T12:00:00`) - 7 * 86_400_000)
    const days = (await readdir(join(this.dir, 'evening')).catch(() => [] as string[]))
      .map((f) => f.match(/^(\d{4}-\d\d-\d\d)\.json$/)?.[1])
      .filter((d): d is string => !!d && d < today && d >= week)
      .sort()
      .reverse()
    for (const d of days) {
      const e = await readFile(this.eveningFile(d), 'utf8').then((x) => JSON.parse(x) as Evening, () => null)
      if (e?.summary?.priorities.length) return e.summary.priorities
    }
    return []
  }

  // ---- Routes under /review

  async http(rest: string[], method: string, body: () => Promise<Record<string, unknown>>, from: { app: boolean }): Promise<Http> {
    const [what, id, sub] = rest
    if (!what && method === 'GET') return { code: 200, data: { items: this.items(), decisions: [...this.st.decisions].reverse().slice(0, 50), held: Object.keys(this.st.held) } }
    if (what === 'settings' && method === 'GET') return { code: 200, data: await this.opts.settings() }
    // Everything below changes something: the user's alone (the app), never a session's or the manager's.
    if (method !== 'GET' && !from.app) return { code: 403, data: { error: 'only the user decides on the review queue' } }
    if (what === 'settings' && method === 'PUT') {
      try {
        const next = patchReviewSettings(await this.opts.settings(), await body())
        await this.opts.saveSettings(next)
        return { code: 200, data: next }
      } catch (e) {
        return { code: 400, data: { error: (e as Error).message } }
      }
    }
    if (what === 'evening') {
      if (!id && method === 'GET') return { code: 200, data: this.eveningNow() }
      if (!id && method === 'POST') {
        const b = await body()
        const tickets = Array.isArray(b.tickets) ? (b.tickets as Parameters<typeof eveningData>[0]['tickets']).filter((t) => t && typeof t.key === 'string' && typeof t.summary === 'string') : []
        return { code: 200, data: await this.eveningReport(tickets, b.refresh === true) }
      }
      if (id === 'summary' && method === 'POST') return { code: 200, data: await this.eveningSummary() }
      return { code: 404, data: { error: 'not found' } }
    }
    if (what === 'decisions' && id) {
      const did = decodeURIComponent(id)
      if (sub === 'undo' && method === 'POST') return { code: 200, data: await this.undo(did) }
      if (!sub && method === 'PATCH') return { code: 200, data: this.ticket(did, await body()) }
      return { code: 404, data: { error: 'not found' } }
    }
    const s = what ? this.host.find(decodeURIComponent(what)) : undefined
    if (!s) return { code: 404, data: { error: 'no such session' } }
    const action = id as ReviewAction
    if (method !== 'POST' || !['accept', 'again', 'discard'].includes(action)) return { code: 404, data: { error: 'not found' } }
    if (action === 'accept') return { code: 200, data: await this.accept(s) }
    if (action === 'discard') return { code: 200, data: { decision: this.discard(s) } }
    const b = await body()
    return { code: 200, data: { decision: await this.again(s, typeof b.text === 'string' ? b.text : '') } }
  }
}

/** config.json's `review`, read and written by the daemon's own config helpers. */
export const reviewSettingsOf = (c: { review?: unknown }): ReviewSettings => parseReviewSettings(c.review)
