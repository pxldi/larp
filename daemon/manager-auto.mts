// The manager's Auto level (shared/manager-auto.mts), its daemon side. Every Auto action goes through `gate()` with a
// fixed set of verbs: start a ticket's session, nudge, answer a question, archive and remove a clean worktree, stop
// a session for a plan limit and resume it. Nothing here merges, pushes, deletes a branch, writes outside LARP or
// touches the soul or the settings: there is no code for it, and what the manager asks for beyond the verbs is
// refused and logged. Idle costs nothing: the only timer is the resume of a held session, and only while one is held.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session, StartRequest } from '../shared/protocol.ts'
import { fallbackText, MANAGER_PREFIX, NUDGE_TEXT, nudgeDue, type ManagerAction, type ManagerConfig } from '../shared/manager.mts'
import {
  answerable,
  AUTO_STATE,
  type AutoBadge,
  type AutoId,
  type AutoState,
  type AutoVerb,
  type BoardTicket,
  capRefusal,
  cleanupDue,
  endsOnQuestion,
  fallbackToday,
  type Held,
  levelLine,
  localDay,
  managerVerb,
  outsideText,
  overBudget,
  parseAutoState,
  startsDue,
  VERB_SWITCH
} from '../shared/manager-auto.mts'
import type { PlanAlert } from '../shared/usage-forecast.mts'
import { cut, oneLine } from '../shared/session-tools.mts'
import { endedBlocked } from '../shared/blocked.mts'
import { KEY } from '../shared/keys.mts'
import type { CostLedger } from './costs.mts'
import type { Sessions } from './sessions.mts'
import { notRemovable, remove as removeWorktree, restore as restoreWorktree } from './worktree.mts'

export interface AutoHost {
  sessions: Sessions
  cfg: () => ManagerConfig
  now: () => number
  dir: string
  actions: () => ManagerAction[]
  /** Log an action (toast, side tab); `quiet`: the manager asked for it, so it is not news to it. */
  log: (a: Omit<ManagerAction, 'id' | 'at'>, o?: { quiet?: boolean }) => ManagerAction
  saveLog: () => void
  /** A message for the manager at its next free turn. */
  tell: (text: string) => void
  /** Its level changed for the manager (Pause, the fallback): what its next turn is told. */
  changed: () => void
  manager: () => Session | undefined
  ledger: CostLedger
  /** The card summary of a session in the review queue (daemon/review-queue.mts); throws when it is not queued. */
  reviewNote?: (s: Session, text: string) => void
}

/** A held session is resumed this long after its limit's reset, so the new period has begun. */
const RESUME_SLACK_MS = 30_000
/** A ticket handed to the app to start counts as started for this long (the app's start takes a moment). */
const HANDED_MS = 2 * 60_000

const nameOf = (s: Pick<Session, 'key' | 'name'>): string => s.key ?? s.name

export class AutoPilot {
  private readonly h: AutoHost
  private st: AutoState = AUTO_STATE
  private timer: NodeJS.Timeout | null = null
  /** Plan alerts still live, per account: when the limit resets. */
  private alerts = new Map<string, { resetsAt: string | null; label: string }>()
  /** Tickets handed to the app to start, and when. */
  private handed = new Map<string, number>()
  /** Clean-ups under way (a stop and a git call take a moment). */
  private busy = new Set<string>()
  private mgrStatus: Session['status'] | null = null
  private saving: Promise<void> = Promise.resolve()

  constructor(h: AutoHost) {
    this.h = h
  }

  private get file(): string {
    return join(this.h.dir, 'auto.json')
  }

  async load(): Promise<void> {
    this.st = parseAutoState(JSON.parse(await readFile(this.file, 'utf8').catch(() => 'null')))
    this.schedule()
    this.badge()
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private save(): void {
    const text = JSON.stringify(this.st, null, 2)
    this.saving = this.saving.then(async () => {
      await mkdir(this.h.dir, { recursive: true })
      await writeFile(`${this.file}.tmp`, text)
      await rename(`${this.file}.tmp`, this.file)
    }).catch((e: Error) => console.error(`larp: manager: auto: ${e.message}`))
  }

  state(): AutoState {
    return this.st
  }

  // ---- The gate

  private level(): boolean {
    const c = this.h.cfg()
    return c.on && c.level === 'auto'
  }

  /** Auto is the level, not paused, not back to Suggest for today, and the switch is on. */
  active(id?: AutoId): boolean {
    return this.level() && !this.st.paused && !fallbackToday(this.st, this.h.now()) && (!id || this.h.cfg().auto[id])
  }

  /** Why a verb may not happen now, or null: level, Pause, the budget, its switch, then the caps. */
  gate(verb: AutoVerb): string | null {
    const c = this.h.cfg()
    if (!c.on) return 'the manager is off'
    if (c.level !== 'auto') return `the level is ${c.level === 'observe' ? 'Observe' : 'Suggest'}, not Auto`
    if (this.st.paused) return 'Auto is paused'
    if (fallbackToday(this.st, this.h.now())) return "back to Suggest for today: the manager's turns reached today's budget"
    const sw = VERB_SWITCH[verb]
    if (!c.auto[sw]) return `the ${sw} switch is off`
    return capRefusal(verb, this.h.actions(), this.h.now(), c.auto)
  }

  private marks(): Set<string> {
    return new Set(this.h.actions().map((a) => a.mark))
  }

  /** The manager asked for something Auto does not do: nothing happens, the log says so. */
  private refuse(asked: string, why: string, s?: Session): never {
    this.h.log(
      { rule: 'autoRefused', what: `refused "${cut(oneLine(asked), 40)}"${s ? ` for ${nameOf(s)}` : ''}`, why, session: s?.id ?? null, undo: null, mark: `refused:${this.h.now()}:${Math.random()}`, auto: true, refused: true },
      { quiet: true }
    )
    throw new Error(`refused: ${why}`)
  }

  // ---- What its row shows, and what the manager hears of the level (the prompt-submit hook)

  badge(): void {
    const m = this.h.manager()
    if (!m) return
    const f = fallbackToday(this.st, this.h.now())
    const next: AutoBadge | null = this.level() ? { paused: this.st.paused, fallback: f ? { usd: f.usd, budget: f.budget } : null } : null
    if (JSON.stringify(next) !== JSON.stringify(m.auto ?? null)) this.h.sessions.update(m, { auto: next })
  }

  /** The level as the manager should know it now. */
  levelText(): string {
    const c = this.h.cfg()
    return levelLine(c.level, c.auto, { paused: this.st.paused, fallback: !!fallbackToday(this.st, this.h.now()) })
  }

  async setPaused(paused: boolean): Promise<AutoState> {
    if (this.st.paused === paused) return this.st
    this.st = { ...this.st, paused, pausedAt: paused ? new Date(this.h.now()).toISOString() : null }
    this.save()
    this.badge()
    this.h.changed()
    // Held sessions whose reset passed while paused come back now.
    this.schedule()
    return this.st
  }

  // ---- Sessions: clean-up and nudges, on every change and every half minute (no model)

  /** True when it acted on the session (the standing rules then leave it alone). */
  onSession(s: Session): boolean {
    if (!this.active() || s.manager || !this.h.sessions.list().includes(s)) return false
    const marks = this.marks()
    if (this.active('cleanup') && !this.busy.has(s.id)) {
      const mark = cleanupDue(s, marks)
      if (mark && !this.gate('archive')) {
        this.busy.add(s.id)
        void this.cleanup(s, mark)
          .catch((e: Error) => console.error(`larp: manager: clean-up of ${nameOf(s)}: ${e.message}`))
          .finally(() => this.busy.delete(s.id))
        return true
      }
    }
    if (this.active('nudge')) {
      const due = nudgeDue(s, marks)
      if (due && !this.gate('nudge') && !this.h.sessions.menuOnScreen(s)) {
        this.h.sessions.say(s, NUDGE_TEXT, { unlessAsking: true })
        this.h.log({ rule: 'autoNudge', what: `nudged ${nameOf(s)}`, why: s.stuck!.text, session: s.id, undo: null, mark: due.replace(/^nudgeStuck:/, 'autoNudge:'), auto: true })
        return true
      }
    }
    return false
  }

  sweep(): void {
    if (!this.active()) return
    for (const s of this.h.sessions.list()) this.onSession(s)
  }

  /** Archive an idle session whose PR was merged or closed; for a merged one, remove the clean worktree LARP made. */
  private async cleanup(s: Session, mark: string): Promise<void> {
    const was = s.running
    const pr = s.pr!
    const w = s.worktree ?? null
    await this.h.sessions.stopped(s)
    if (!this.h.sessions.list().includes(s) || s.archived) return
    this.h.sessions.rename(s, undefined, undefined, true)
    let removed = false
    let kept: string | null = null
    const shared = w && this.h.sessions.list().some((x) => x.id !== s.id && !x.archived && x.worktree?.path === w.path)
    if (w && pr.state === 'merged') {
      kept = shared ? 'another session works in it' : await notRemovable(w)
      if (!kept) {
        await removeWorktree(w).then(
          () => void (removed = true),
          (e: Error) => void (kept = e.message)
        )
      }
    }
    this.h.log({
      rule: 'autoCleanup',
      what: `archived ${nameOf(s)}${removed ? ' and removed its worktree' : ''}`,
      why: `PR #${pr.number} was ${pr.state} and the session was idle${kept && w?.created ? `; worktree kept: ${kept}` : ''}`,
      session: s.id,
      undo: 'cleanup',
      wasRunning: was,
      mark,
      auto: true,
      worktree: w && removed ? { path: w.path, branch: w.branch, repo: w.repo, removed: true } : null
    })
  }

  // ---- The board: tickets in the user's column get a session

  /** The tickets to start now; the app starts them with the ticket as the brief and comes back through start(). */
  board(present: BoardTicket[]): BoardTicket[] {
    if (!this.active('start') || this.gate('start')) return []
    const now = this.h.now()
    for (const [k, at] of this.handed) if (now - at > HANDED_MS) this.handed.delete(k)
    const c = this.h.cfg().auto
    const log = this.h.actions()
    const today = localDay(now)
    const startsToday = log.filter((a) => a.rule === 'autoStart' && a.auto && !a.refused && localDay(Date.parse(a.at)) === today).length
    const hour = log.filter((a) => a.auto && !a.refused && a.rule !== 'autoResume' && a.rule !== 'autoFallback' && now - Date.parse(a.at) < 3_600_000).length
    const room = Math.min(c.startsPerDay - startsToday, c.perHour - hour) - this.handed.size
    const due = startsDue(present.filter((t) => KEY.test(t.key)), c.column, this.h.sessions.list(), this.marks(), new Set(this.handed.keys()), room)
    for (const t of due) this.handed.set(t.key, now)
    return due
  }

  /** A ticket handed to the app that did not start (held for its questions): no longer counted against the room. */
  forget(key: string): void {
    this.handed.delete(key)
  }

  /** The app starts a ticket's session Auto picked: checked again here, logged with stop, archive and worktree removal as Undo. */
  async start(req: StartRequest, why: string): Promise<Session> {
    const key = req.key ?? ''
    this.handed.delete(key)
    const no = this.gate('start')
    if (no) throw new Error(`Auto does not start sessions now: ${no}`)
    if (!KEY.test(key)) throw new Error('a ticket key')
    if (this.marks().has(`autoStart:${key}`)) throw new Error(`Auto started ${key} before`)
    // Auto starts in the default permission mode: never one the manager or the board names.
    const { mode: _mode, ...rest } = req as StartRequest & { mode?: unknown }
    const s = await this.h.sessions.start({ ...rest, worktree: true })
    const w = s.worktree
    this.h.log({
      rule: 'autoStart',
      what: `started a session for ${key}`,
      why,
      session: s.id,
      undo: 'stop-archive',
      mark: `autoStart:${key}`,
      auto: true,
      worktree: w?.created ? { path: w.path, branch: w.branch, repo: w.repo, removed: false } : null
    })
    return s
  }

  // ---- The manager's own requests (the act tool)

  async act(a: Record<string, unknown>): Promise<Record<string, unknown>> {
    const str = (k: string): string => (typeof a[k] === 'string' ? (a[k] as string).trim() : '')
    const t = str('session') ? this.h.sessions.find(str('session')) : undefined
    const v = managerVerb(a.action)
    if ('refused' in v) this.refuse(String(a.action ?? ''), v.refused, t)
    const verb = (v as { verb: 'answer' | 'nudge' | 'pause' | 'summary' }).verb
    // A review card's summary: words on a card the user reads, no action on the session. Auto only; the user
    // alone accepts a card or sends it back.
    if (verb === 'summary') {
      if (!this.active()) this.refuse('summary', `${this.gate('nudge') ?? 'Auto is not active'}; the card shows the session's own reply`, t)
      if (!t) throw new Error('session: the id or key of a session in the review queue')
      if (!this.h.reviewNote) throw new Error('no review queue')
      this.h.reviewNote(t, str('text'))
      return { done: 'summary', session: nameOf(t) }
    }
    const no = this.gate(verb)
    if (no) this.refuse(verb, `${no}; propose a card instead`, t)
    if (!t) throw new Error('session: the id or key of a session')
    if (t.manager) this.refuse(verb, 'not on the manager itself', t)
    const why = cut(oneLine(str('why')), 300)
    if (!why) throw new Error('why missing: what makes this clear')
    if (verb === 'pause') return this.hold(t, why)
    // Text typed after an auto mode block could talk the session into the action another way; the user decides.
    if (endedBlocked(t)) this.refuse(verb, 'auto mode blocked a call in its last turn; only the user answers that', t)
    const text = str('text')
    if (verb === 'nudge') {
      if (!text) throw new Error('text missing: the short message')
      const out = outsideText(text)
      if (out) this.refuse('nudge', `the text asks for ${out}; propose it as a card`, t)
      if (!t.running) throw new Error(`${nameOf(t)} is not running`)
      if (t.ask || this.h.sessions.menuOnScreen(t)) this.refuse('nudge', 'it waits at a prompt; a nudge would answer it', t)
      if (t.status === 'working' && !t.stuck) throw new Error(`${nameOf(t)} is working and not stuck`)
      this.h.sessions.cancelSelfArchive(t)
      this.h.sessions.say(t, `${MANAGER_PREFIX} ${text}`, { unlessAsking: true })
      const e = this.h.log({ rule: 'autoNudge', what: `nudged ${nameOf(t)}`, why, session: t.id, undo: null, mark: `autoNudge:${t.id}:${this.h.now()}`, auto: true, answer: text }, { quiet: true })
      return { done: e.id }
    }
    // answer
    const choice = str('choice')
    if (t.ask) {
      const no2 = answerable(t.ask, t.agent)
      if (no2) this.refuse('answer', no2, t)
      const q = [t.ask.title, t.ask.question].filter(Boolean).join(' · ')
      const out = outsideText([q, choice, text].join('\n'))
      if (out) this.refuse('answer', `the question or the answer is about ${out}; propose it as a card`, t)
      const r = await this.h.sessions.answerQuestion(t, { ask: str('ask'), choice, text })
      const e = this.h.log(
        { rule: 'autoAnswer', what: `answered a question in ${nameOf(t)}`, why, session: t.id, undo: null, mark: `autoAnswer:${t.id}:${str('ask')}:${this.h.now()}`, auto: true, question: cut(r.question, 300), answer: r.answer },
        { quiet: true }
      )
      return { done: e.id, answered: r.answer }
    }
    // No prompt: a turn that ended on a question in its reply gets the answer typed in.
    if (!t.running || t.status !== 'waiting' || this.h.sessions.menuOnScreen(t)) this.refuse('answer', 'no question waits in it', t)
    const last = (await this.h.sessions.cli(t).lastReply(t, 4000).catch(() => null))?.text ?? t.last?.text ?? ''
    if (!endsOnQuestion(last)) this.refuse('answer', 'its last reply asks nothing', t)
    if (!text) throw new Error('text missing: the answer to type')
    const tail = cut(oneLine(last.slice(-300)), 300)
    const out = outsideText(`${tail}\n${text}`)
    if (out) this.refuse('answer', `the question or the answer is about ${out}; propose it as a card`, t)
    this.h.sessions.cancelSelfArchive(t)
    this.h.sessions.say(t, `${MANAGER_PREFIX} ${text}`, { unlessAsking: true })
    const e = this.h.log({ rule: 'autoAnswer', what: `answered a question in ${nameOf(t)}`, why, session: t.id, undo: null, mark: `autoAnswer:${t.id}:${this.h.now()}`, auto: true, question: tail, answer: text }, { quiet: true })
    return { done: e.id, answered: text }
  }

  // ---- Plan limits: stop a session the manager names on an account that runs out soon, resume it after the reset

  /** The usage board's alerts (daemon/usage.mts); the closing line of its message when Auto holds limits. */
  limits(list: PlanAlert[]): string | null {
    for (const x of list) this.alerts.set(x.account.id, { resetsAt: x.resetsAt, label: x.label })
    if (!this.active('limits')) return null
    return 'You are at the Auto level: pause lower-priority sessions on that account yourself with act (action pause, session, why). LARP resumes them after the reset. No answer is needed otherwise.'
  }

  private async hold(t: Session, why: string): Promise<Record<string, unknown>> {
    const al = t.account ? this.alerts.get(t.account) : undefined
    if (!al) this.refuse('pause', 'its account has no plan limit running out', t)
    const until = al!.resetsAt && Date.parse(al!.resetsAt) > this.h.now() ? al!.resetsAt : null
    if (!until) this.refuse('pause', 'no reset time is known, so it could not be resumed', t)
    if (!t.running) throw new Error(`${nameOf(t)} is not running`)
    await this.h.sessions.stopped(t)
    const e = this.h.log(
      { rule: 'autoHold', what: `stopped ${nameOf(t)} until its plan limit resets`, why: `${why} (${al!.label} limit; resumes ${new Date(until!).toTimeString().slice(0, 5)})`, session: t.id, undo: 'resume', mark: `autoHold:${t.id}:${until}`, auto: true },
      { quiet: true }
    )
    this.st = { ...this.st, held: [...this.st.held.filter((x) => x.session !== t.id), { session: t.id, account: t.account!, until: until!, at: e.at, action: e.id }] }
    this.save()
    this.schedule()
    return { done: e.id, resumes: until }
  }

  /** One timer for the next held session's reset, only while one is held and Auto is not paused. */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.st.held.length || this.st.paused) return
    const next = Math.min(...this.st.held.map((x) => Date.parse(x.until))) + RESUME_SLACK_MS
    this.timer = setTimeout(() => void this.resumeDue(), Math.max(0, Math.min(next - this.h.now(), 2 ** 31 - 1)))
    this.timer.unref()
  }

  private async resumeDue(): Promise<void> {
    this.timer = null
    if (this.st.paused) return
    const now = this.h.now()
    const due = this.st.held.filter((x) => Date.parse(x.until) + RESUME_SLACK_MS <= now)
    this.st = { ...this.st, held: this.st.held.filter((x) => !due.includes(x)) }
    this.save()
    for (const x of due) {
      // The hold is over either way: its Undo would resume a session that is no longer held.
      const hold = this.h.actions().find((a) => a.id === x.action)
      if (hold) hold.undo = null
      const s = this.h.sessions.find(x.session)
      // The user resumed or archived it meanwhile: theirs now.
      if (!s || s.archived || s.running) continue
      await this.h.sessions.resume(s).then(
        () => this.h.log({ rule: 'autoResume', what: `resumed ${nameOf(s)}`, why: 'its plan limit reset', session: s.id, undo: null, mark: `autoResume:${s.id}:${x.until}`, auto: true }),
        (e: Error) => console.error(`larp: manager: resume of ${nameOf(s)}: ${e.message}`)
      )
    }
    if (due.length) this.h.saveLog()
    this.schedule()
  }

  // ---- The budget for its own turns: checked when a turn of the manager ends, no timer

  managerSeen(m: Session): void {
    const was = this.mgrStatus
    this.mgrStatus = m.status
    this.badge()
    if (was === 'working' && m.status !== 'working') void this.checkBudget(m).catch((e: Error) => console.error(`larp: manager: budget: ${e.message}`))
  }

  async checkBudget(m: Session): Promise<boolean> {
    const now = this.h.now()
    if (!this.level() || fallbackToday(this.st, now)) return false
    const path = this.h.sessions.cli(m).transcriptPath(m)
    if (!path) return false
    const day = localDay(now)
    const from = new Date(`${day}T00:00:00`).getTime()
    const usd = (await this.h.ledger.session(path, from)).get(day)?.usd ?? 0
    const budget = this.h.cfg().auto.budgetUsd
    if (!overBudget(usd, budget)) return false
    this.st = { ...this.st, fallback: { day, usd: Math.round(usd * 100) / 100, budget } }
    this.save()
    this.badge()
    this.h.changed()
    this.h.log({ rule: 'autoFallback', what: 'is back to Suggest for today', why: `its own turns cost about $${usd.toFixed(2)} of the $${budget.toFixed(2)} Auto budget today (estimate at API prices)`, session: null, undo: null, mark: `autoFallback:${day}`, auto: true })
    this.h.tell(fallbackText(usd, budget))
    return true
  }

  // ---- Undo

  /** Take back what Auto did; false when the action is not one of its kinds. */
  async undo(a: ManagerAction, s: Session): Promise<boolean> {
    if (a.undo === 'resume') {
      this.st = { ...this.st, held: this.st.held.filter((x) => x.action !== a.id) }
      this.save()
      this.schedule()
      if (s.archived) this.h.sessions.rename(s, undefined, undefined, false)
      if (!s.running) await this.h.sessions.resume(s)
      return true
    }
    if (a.undo === 'cleanup') {
      if (a.worktree?.removed) {
        await restoreWorktree({ ...a.worktree, created: true })
        a.worktree = { ...a.worktree, removed: false }
      }
      this.h.sessions.rename(s, undefined, undefined, false)
      if (a.wasRunning) await this.h.sessions.resume(s)
      return true
    }
    if (a.undo === 'stop-archive') {
      // Stop and wait for the exit (a late exit must not undo the archive), archive, then the worktree it made.
      await this.h.sessions.stopped(s)
      this.h.sessions.rename(s, undefined, undefined, true)
      const w = s.worktree
      if (w?.created) {
        const shared = this.h.sessions.list().some((x) => x.id !== s.id && !x.archived && x.worktree?.path === w.path)
        const kept = shared ? 'another session works in it' : await notRemovable(w)
        if (kept) a.undoNote = `worktree kept: ${kept}`
        else
          await removeWorktree(w).then(
            () => void (a.worktree = { path: w.path, branch: w.branch, repo: w.repo, removed: true }),
            (e: Error) => void (a.undoNote = `worktree kept: ${e.message}`)
          )
      }
      return true
    }
    return false
  }

  // ---- The Daily: what it did on its own on a day

  doneOn(day: string): ManagerAction[] {
    return this.h.actions().filter((a) => a.auto && !a.refused && localDay(Date.parse(a.at)) === day)
  }
}

export type { Held }
