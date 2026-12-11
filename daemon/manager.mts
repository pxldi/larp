// The manager session's daemon side (shared/manager.mts): one optional Claude Code session that watches the others.
// It hears of them through the daemon's own events, batched into one message at most every few minutes and only
// when something changed, typed in at its free turn. Idle costs nothing: no timer runs and nothing is typed while no
// event waits. The stuck marks and the inbox need no model and work with the manager off.
import { existsSync, type FSWatcher, mkdirSync, watch } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { CheckResult, DaemonEvent, HeldStart, Session, StartRequest, TranscriptItem } from '../shared/protocol.ts'
import { heldTitle, heldWhy } from '../shared/clarify.mts'
import { canDeliver } from '../shared/subsessions.mts'
import {
  ACTIONS_MAX,
  MANAGER_PREFIX,
  archiveDue,
  awayDue,
  awayText,
  boardEvent,
  type BoardChange,
  ciGap,
  CI_FIRST_MS,
  type ManagerAction,
  managerName,
  nudgeDue,
  NUDGE_TEXT,
  type RuleId,
  ticketStartDue,
  type Activity,
  Batcher,
  batchText,
  briefText,
  inboxOf,
  MANAGER_DEFAULTS,
  MANAGER_PROPOSALS_MAX,
  type ManagerConfig,
  type ManagerEvent,
  MESSAGE_MAX,
  NOTES_MAX,
  PROPOSAL_ACTIONS,
  type ProposalAction,
  sameStuck,
  type Snap,
  snapOf,
  watched,
  stepErrors,
  stillTrue,
  stuckOf,
  eventsOf
} from '../shared/manager.mts'
import { BRIEF_MAX, cut, oneLine, type Proposal, shortId, TITLE_MAX } from '../shared/session-tools.mts'
import { addTally, budgetsPassed, dayOf, type ProjectCost, type Tally, zero } from '../shared/costs.mts'
import { membership, type Project } from '../shared/projects.mts'
import { KEY } from '../shared/keys.mts'
import { CostLedger } from './costs.mts'
import { DailyData } from './daily.mts'
import { type Daily, type DailyPlanItem, type DailyTicket, dayWindow, parsePlan, planAsk, planDue } from '../shared/daily.mts'
import { Registry } from './registry.mts'
import { APP_ID } from '../shared/brand.mts'
import type { Role } from './agent-cli.mts'
import { expand } from './panel.mts'
import type { Sessions } from './sessions.mts'
import { CONFIG_DIR, STATE } from './state.mts'
import { managerPrompt } from '../shared/manager-prompt.mts'
import { AutoPilot } from './manager-auto.mts'
import { type GroupHooks, GroupWatch } from './manager-groups.mts'
import { AUTO_RULES, type BoardTicket } from '../shared/manager-auto.mts'
import type { PlanAlert } from '../shared/usage-forecast.mts'
import { applySoulEdit, SOUL_EDIT_MAX, SOUL_FILE, SOUL_MAX, soulText, soulUpdate } from '../shared/soul.mts'

/** The manager's own folder: it touches no repository. Its notes are in it. */
export const MANAGER_DIR = join(STATE, 'manager')
/** Its auto-compact window: its turns are short and each one sends the whole context again. */
const WINDOW = 200_000
/** How often working sessions are checked for the stuck rules (no model, no files read). */
const STUCK_EVERY = 30_000
/** A failed result older than this when it reaches the daemon (a resumed session's history) does not count. */
const ERROR_FRESH_MS = 10 * 60_000
/** How long a one-off ask (the end-of-day summary) waits for its reply before the away and Daily asks may go again. */
const ONCE_MS = 10 * 60_000

export interface ManagerOptions {
  /** config.json's `manager`, read again on every start of the manager. */
  config: () => Promise<ManagerConfig>
  clock?: () => number
  /** The wait after the first event of a quiet time, so a burst goes out as one message (ms). */
  gatherMs?: number
  /** Writes to config.json's `manager` what the user changed on its session: a new name, or off after archiving or removing it. */
  save?: (patch: Partial<ManagerConfig>) => Promise<void>
  /** The interval between batches in ms instead of the setting's minutes (tests). */
  everyMs?: number
  stuckEveryMs?: number
  dir?: string
  /** A project (id or name) to its id and folders; throws when there is none such. */
  project?: (ref: string) => { id: string; folders: string[] }
  /** The project list, for costs per project. */
  projects?: () => Project[]
  /** Tells the apps what a rule did (a toast with Undo). */
  told?: (a: ManagerAction, byName: string) => void
  /** The CI poll's first wait for a new PR, and its waits after that (tests). */
  ciFirstMs?: number
  ciGap?: typeof ciGap
  /** At most one budget check per this many ms while sessions work (tests). */
  budgetEveryMs?: number
  /** The user's soul file (shared/soul.mts); default soul.md in the config folder, next to config.json. */
  soulFile?: string
  /** The priorities the last end-of-day report before that day set (daemon/review-queue.mts), for its plan. */
  carried?: (today: string) => Promise<DailyPlanItem[]>
  /** The card summary the manager writes at the Auto level (act summary; daemon/review-queue.mts). */
  reviewNote?: (s: Session, text: string) => void
  /** Takes back a model escalation Auto made (daemon/model-choice.mts). */
  undoModel?: (s: Session) => Promise<boolean>
  /** Reads a board start's brief first (shared/clarify.mts); null when asking is off for board starts. */
  check?: (req: StartRequest) => Promise<CheckResult | null>
  /** Topic groups in projects (daemon/manager-groups.mts): the manager proposes them. */
  groups?: GroupHooks
}

/** A rule's budget check runs at most this often, and only while transcripts grow. */
const BUDGET_EVERY = 2 * 60_000
/** Events the away brief looks back on: when the manager heard of something, sent to it or not. */
const HAPPENED_MAX = 500

type Http = { code: number; data: unknown }
type From = { app: boolean; caller?: Session }

const sh = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`

/** The manager's role prompt: the user's own copy in ~/.config/larp/prompts/manager.md replaces the one LARP ships. */
async function template(): Promise<string> {
  const own = await readFile(join(CONFIG_DIR, 'prompts', 'manager.md'), 'utf8').catch(() => '')
  return own.trim() ? own : readFile(join(import.meta.dirname, 'prompts', 'manager.md'), 'utf8')
}

/** The template a new soul file starts as: sections the user fills in, with hints in comments that are not sent. */
export const soulTemplate = (): Promise<string> => readFile(join(import.meta.dirname, 'prompts', 'soul.md'), 'utf8')

const validChange = (c: unknown): c is BoardChange => {
  const x = c as BoardChange
  return !!x && typeof x.key === 'string' && KEY.test(x.key) && typeof x.tracker === 'string' && typeof x.summary === 'string' && ['created', 'moved', 'assigned'].includes(x.kind) && typeof x.column === 'string'
}

export class Manager {
  private readonly sessions: Sessions
  private readonly opts: ManagerOptions
  private readonly now: () => number
  readonly dir: string
  private cfg: ManagerConfig = MANAGER_DEFAULTS
  private batch: Batcher
  private snaps = new Map<string, Snap>()
  private activity = new Map<string, Activity>()
  private timer: NodeJS.Timeout | null = null
  private stuckTimer: NodeJS.Timeout | null = null
  private briefAsked = false
  /** What was typed into the manager, for the API and tests: when, and how many events. */
  readonly sent: { at: number; events: number; brief: boolean; away?: boolean; daily?: boolean }[] = []
  /** When it heard of something (any event), for the away brief. */
  private happened: number[] = []
  /** The user came back and a brief is due: since when they were away, and when it was asked. */
  private awayAsk: { since: number; at: number } | null = null
  private awayTyped: { since: number; at: number } | null = null
  /** What its rules did, newest last; each entry's mark keeps a rule from acting on the same thing twice. */
  private actions: ManagerAction[] = []
  private actionsFile: Registry<ManagerAction>
  /** CI polls per session: when next, and the wait that grows while nothing changes. */
  private ci = new Map<string, { next: number; gap: number | null; key: string }>()
  private ciTimer: NodeJS.Timeout | null = null
  private ciBusy = false
  readonly ledger = new CostLedger()
  private budgetTimer: NodeJS.Timeout | null = null
  private budgetAt = -Infinity
  /** Today's overview (kept in daily/<day>.json), whether its plan is still to be typed, and when it was typed. */
  private dailyNow: Daily | null = null
  private dailyAsk = false
  private dailyTyped: { day: string; at: number } | null = null
  private dailyData: DailyData
  /** Another part of LARP's one ask (the end-of-day report), and the one typed and waiting for its reply. */
  private once: { text: string; done: (reply: string, at: string) => void } | null = null
  private onceTyped: { at: number; done: (reply: string, at: string) => void } | null = null
  /** The user's soul file, the soul as last read from it (what the manager gets), and the watch on its folder. */
  readonly soulFile: string
  private soulNow = ''
  private soulWatch: FSWatcher | null = null
  private soulTimer: NodeJS.Timeout | null = null

  /** The Auto level (daemon/manager-auto.mts): every action it takes goes through its gate. */
  readonly auto: AutoPilot
  private readonly groups: GroupWatch | null

  constructor(sessions: Sessions, opts: ManagerOptions) {
    this.sessions = sessions
    this.opts = opts
    this.now = opts.clock ?? Date.now
    this.dir = opts.dir ?? MANAGER_DIR
    this.auto = new AutoPilot({
      sessions,
      cfg: () => this.cfg,
      now: () => this.now(),
      dir: this.dir,
      actions: () => this.actions,
      log: (a, o) => this.log(a, o),
      saveLog: () => void this.actionsFile.save(),
      tell: (t) => this.tell(t),
      changed: () => void this.syncState().catch((e: Error) => console.error(`larp: manager: ${e.message}`)),
      manager: () => this.session(),
      ledger: this.ledger,
      reviewNote: (s, text) => this.opts.reviewNote?.(s, text)
    })
    this.soulFile = opts.soulFile ?? join(CONFIG_DIR, SOUL_FILE)
    this.groups = opts.groups ? new GroupWatch({ file: join(this.dir, 'groups.json'), hooks: opts.groups, sessions: () => sessions.list(), now: () => this.now() }) : null
    this.batch = new Batcher(this.every(this.cfg), opts.gatherMs)
    this.dailyData = new DailyData({ list: () => sessions.list(), transcriptPath: (s) => sessions.cli(s).transcriptPath(s) }, () => opts.projects?.() ?? [], this.now)
    this.actionsFile = new Registry(join(this.dir, 'actions.json'), () => this.actions, (v) => {
      if (!Array.isArray(v)) throw new Error('not a list')
      return v as ManagerAction[]
    })
  }

  private managerId: string | null = null

  private every(c: ManagerConfig): number {
    return this.opts.everyMs ?? c.everyMin * 60_000
  }

  get notesFile(): string {
    return join(this.dir, 'notes.md')
  }

  /** The manager session, if there is one (one per install). */
  session(): Session | undefined {
    return this.sessions.list().find((s) => s.manager)
  }

  /** After the sessions loaded: stale marks go, the manager starts or stops as config.json says, checks begin. */
  async load(): Promise<void> {
    this.cfg = await this.opts.config().catch(() => MANAGER_DEFAULTS)
    this.batch.everyMs = this.every(this.cfg)
    this.actions = (await this.actionsFile.load()).slice(-ACTIONS_MAX)
    await this.auto.load()
    await this.groups?.load()
    for (const s of this.sessions.list()) {
      if (s.stuck) this.sessions.update(s, { stuck: null })
      this.snaps.set(s.id, snapOf(s))
    }
    if (this.cfg.on) await this.ensure().catch((e: Error) => console.error(`larp: manager: ${e.message}`))
    else this.off()
    this.stuckTimer = setInterval(() => this.checkAll(), this.opts.stuckEveryMs ?? STUCK_EVERY)
    this.stuckTimer.unref()
    await this.refreshSoul().catch((e: Error) => console.error(`larp: manager: soul: ${e.message}`))
    await this.syncState().catch((e: Error) => console.error(`larp: manager: ${e.message}`))
    this.watchSoul()
  }

  stop(): void {
    this.auto.stop()
    this.soulWatch?.close()
    this.soulWatch = null
    if (this.soulTimer) clearTimeout(this.soulTimer)
    this.soulTimer = null
    if (this.timer) clearTimeout(this.timer)
    if (this.stuckTimer) clearInterval(this.stuckTimer)
    if (this.ciTimer) clearTimeout(this.ciTimer)
    if (this.budgetTimer) clearTimeout(this.budgetTimer)
    this.timer = null
    this.stuckTimer = null
    this.ciTimer = null
    this.budgetTimer = null
  }

  config(): ManagerConfig {
    return this.cfg
  }

  /** New settings: on and off start and stop it; a new model, effort or name restarts it once it is idle. */
  async apply(next: ManagerConfig): Promise<void> {
    const was = this.cfg
    this.cfg = next
    this.batch.everyMs = this.every(next)
    if (next.on && !was.on) await this.ensure()
    else if (!next.on && was.on) this.off()
    else {
      const m = this.session()
      if (m) this.look(m)
      // Model and effort are flags of its process. Its name and level reach it through its prompt-submit hook.
      if (m && next.on && (next.model !== was.model || next.effort !== was.effort)) await this.restartIdle(m)
    }
    this.auto.badge()
    await this.syncState().catch((e: Error) => console.error(`larp: manager: ${e.message}`))
    if (next.stuckMin !== was.stuckMin || next.errorRepeat !== was.errorRepeat) this.checkAll()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.schedule()
    this.scheduleCi()
    // A rule turned on acts on what is true now (a session merged an hour ago and idle since).
    if (next.on) for (const s of this.sessions.list()) this.rules(s)
  }

  private async restartIdle(m: Session): Promise<void> {
    if (m.running && m.status !== 'working') await this.sessions.restart(m)
  }

  /** Its session's name and icon as the settings say. */
  private look(m: Session): void {
    if (m.name !== this.cfg.name) this.sessions.rename(m, this.cfg.name, undefined)
    if (m.managerIcon !== this.cfg.icon) this.sessions.update(m, { managerIcon: this.cfg.icon })
  }

  /** The manager runs: made once, brought back from off, resumed when stopped. */
  async ensure(): Promise<Session> {
    await mkdir(this.dir, { recursive: true })
    // The first time it is turned on, the user gets a soul file to fill in.
    await this.ensureSoul().catch((e: Error) => console.error(`larp: manager: soul: ${e.message}`))
    // What happened while it was off is not news to it.
    for (const s of this.sessions.list()) this.snaps.set(s.id, snapOf(s))
    let m = this.session()
    if (!m) {
      m = await this.sessions.start({ dir: this.dir, name: this.cfg.name, manager: true, model: this.cfg.model, effort: this.cfg.effort })
      this.sessions.update(m, { managerIcon: this.cfg.icon })
      return m
    }
    this.look(m)
    if (m.archived) this.sessions.rename(m, undefined, undefined, false)
    if (!m.running) await this.sessions.resume(m)
    return m
  }

  /** Off: no events, no timer; its process stops and it is put away (its conversation and notes stay). */
  private off(): void {
    this.batch.clear()
    this.briefAsked = false
    this.awayAsk = null
    this.ci.clear()
    if (this.ciTimer) clearTimeout(this.ciTimer)
    this.ciTimer = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const m = this.session()
    if (m && !m.archived) this.sessions.rename(m, undefined, undefined, true)
  }

  private turnedOff(): void {
    this.cfg = { ...this.cfg, on: false }
    this.batch.clear()
    this.briefAsked = false
    this.awayAsk = null
    this.ci.clear()
    if (this.ciTimer) clearTimeout(this.ciTimer)
    this.ciTimer = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    void this.opts.save?.({ on: false }).catch((err: Error) => console.error(`larp: manager: ${err.message}`))
  }

  /**
   * LARP's rules for the manager, each a block the soul comes after and cannot change: its role prompt (the user's
   * own copy replaces the shipped one). Hard rules of another level go in this list too.
   */
  private async fixedRules(cfg: ManagerConfig): Promise<string[]> {
    const role = (await template()).replace(/\{notes\}/g, this.notesFile.replace(homedir(), '~')).replace(/\{name\}/g, cfg.name)
    return [role, AUTO_RULES, `Now: ${this.stateLine(cfg)}`]
  }

  // ---- Its name and level for a conversation already running (Claude Code pins the system prompt on --resume)

  private get stateSent(): string {
    return join(this.dir, 'state.sent.md')
  }

  private get stateGiven(): string {
    return join(this.dir, 'state.given.md')
  }

  private stateLine(cfg = this.cfg): string {
    return `You are ${cfg.name}. ${this.auto.levelText()}`
  }

  private stateWritten: string | null = null

  /** Write its name and level where its prompt-submit hook finds them; its next turn gets them once when they changed. */
  async syncState(): Promise<void> {
    const text = `${MANAGER_PREFIX} ${this.stateLine()}\n`
    if (text === this.stateWritten) return
    await mkdir(this.dir, { recursive: true })
    if ((await readFile(this.stateSent, 'utf8').catch(() => null)) !== text) await writeFile(this.stateSent, text)
    this.stateWritten = text
  }

  /**
   * The manager's role on every start and resume: its prompt (LARP's rules, then the user's soul), its notes after a
   * compaction, its model, no built-in tools.
   */
  async role(s: Session): Promise<Role> {
    const cfg = await this.opts.config().catch(() => this.cfg)
    await mkdir(this.dir, { recursive: true })
    const soul = await this.refreshSoul()
    const text = managerPrompt({ rules: await this.fixedRules(cfg), soul })
    const file = join(STATE, `${s.id}.prompt.md`)
    await writeFile(file, text)
    // Claude Code keeps the system prompt a conversation started with, also on --resume (seen on 2.1.345), so only a
    // new conversation has this soul in it. Later changes reach it through the hook below.
    const path = this.sessions.cli(s).transcriptPath(s)
    const fresh = !(path && existsSync(path))
    if (fresh || (!soul && !existsSync(this.soulGiven))) await writeFile(this.soulGiven, await readFile(this.soulSent, 'utf8'))
    // The same for its name and level: a new conversation has them in its prompt.
    await this.syncState()
    if (fresh) await writeFile(this.stateGiven, await readFile(this.stateSent, 'utf8'))
    const sent = sh(this.soulSent)
    const given = sh(this.soulGiven)
    const stSent = sh(this.stateSent)
    const stGiven = sh(this.stateGiven)
    return {
      prompt: { file, text },
      addDirs: [],
      hooks: {
        // After a compaction its notes come back on their own (a SessionStart hook's output goes into the context),
        // and the soul as it is now, also when there is none: the summary may have dropped the update that emptied it.
        afterCompact: `printf '%s\\n' 'Your notes (the notes tool), as you left them:'; cat ${sh(this.notesFile)} 2>/dev/null; echo; cat ${sent} 2>/dev/null; cp ${sent} ${given} 2>/dev/null; echo; cat ${stSent} 2>/dev/null; cp ${stSent} ${stGiven} 2>/dev/null; true`,
        // A soul changed since the conversation got the last one: its next turn gets it, once, with no restart.
        // Its name or level changed (a rename, Auto on or off, Pause, the budget fallback): the same way.
        promptSubmit: `if [ -f ${sent} ] && [ "$(cat ${sent})" != "$(cat ${given} 2>/dev/null)" ]; then cat ${sent}; cp ${sent} ${given}; fi; if [ -f ${stSent} ] && [ "$(cat ${stSent})" != "$(cat ${stGiven} 2>/dev/null)" ]; then cat ${stSent}; cp ${stSent} ${stGiven}; fi; true`
      },
      window: WINDOW,
      mode: null,
      model: cfg.model,
      effort: cfg.effort,
      // No shell, no files, no subagents: its LARP tools only, and those never ask.
      tools: [],
      allowedTools: [`mcp__${APP_ID}`],
      strictMcp: true
    }
  }

  // ---- Events

  /** Every event the daemon sends to the apps comes here too. */
  observe(e: DaemonEvent): void {
    if (e.type === 'removed') {
      this.snaps.delete(e.id)
      this.activity.delete(e.id)
      // Removed like any session: it is off, so the setting does not say on with no session behind it.
      if (e.id === this.managerId && this.cfg.on) this.turnedOff()
      return
    }
    if (e.type !== 'session') return
    const s = e.session
    if (s.manager) {
      this.managerId = s.id
      // Archived from its tab like any session: the same as off.
      if (s.archived && this.cfg.on) return this.turnedOff()
      // Renamed like any session (its row's Rename): the setting follows, so the name holds after a restart.
      const n = managerName(s.name)
      if (n && n !== this.cfg.name && s.nameFrom === 'user') {
        this.cfg = { ...this.cfg, name: n }
        void this.opts.save?.({ name: n }).catch((err: Error) => console.error(`larp: manager: ${err.message}`))
        void this.syncState().catch((err: Error) => console.error(`larp: manager: ${err.message}`))
        return
      }
      this.auto.managerSeen(s)
      this.catchAway(s)
      this.catchDaily(s)
      this.catchOnce(s)
      // Its turn is free again: what waited for it goes in now.
      this.deliverAway()
      this.deliverDaily()
      this.deliverOnce()
      this.deliverBrief()
      this.flush()
      return
    }
    // The mutable session itself comes with every event: the change is told by the last snapshot.
    const prev = this.snaps.get(s.id)
    const events = eventsOf(prev, s, this.now())
    this.snaps.set(s.id, snapOf(s))
    if (prev && prev.status !== s.status) this.check(s)
    if (!this.cfg.on) return
    this.rules(s)
    if (prev && (prev.pr !== snapOf(s).pr || prev.running !== s.running || s.archived)) this.scheduleCi()
    // A finished turn: is its project crowded with sessions in no topic group, or does it fit one?
    if (this.groups && this.cfg.level !== 'observe' && events.some((x) => x.k === 'finished')) events.push(...this.groups.check(s))
    this.hear(events)
  }

  /** Events for the next batch (also from the review queue); the away brief remembers that something happened. */
  hear(events: ManagerEvent[]): void {
    if (!events.length) return
    this.happened.push(...events.map((e) => e.at))
    if (this.happened.length > HAPPENED_MAX) this.happened.splice(0, this.happened.length - HAPPENED_MAX)
    this.batch.add(events)
    this.schedule()
  }

  /** A running session's transcript items: something happened, and a run of the same failure grows or ends. */
  items(s: Session, items: TranscriptItem[]): void {
    if (items.length) this.budgetSoon()
    if (s.manager || !items.length) return
    const now = this.now()
    const was = this.activity.get(s.id)
    const errors = stepErrors(was?.errors ?? null, items, now, (at) => now - Date.parse(at) < ERROR_FRESH_MS)
    this.activity.set(s.id, { at: now, errors })
    if ((errors?.n ?? 0) !== (was?.errors?.n ?? 0)) this.check(s)
  }

  /** Mark or unmark one session by the stuck rules. */
  private check(s: Session): void {
    if (s.manager || !this.sessions.list().includes(s)) return
    const now = this.now()
    const st = stuckOf(s, this.activity.get(s.id), now, this.cfg)
    if (sameStuck(st, s.stuck)) return
    this.sessions.update(s, { stuck: st ? { k: st.k, text: st.text, since: new Date(st.since).toISOString() } : null })
  }

  private checkAll(): void {
    for (const s of this.sessions.list()) if (s.stuck || (s.running && !s.archived)) this.check(s)
    // What Auto waited for (its hourly cap, a turn that ended) gets another look; nothing is read unless due.
    this.auto.sweep()
  }

  /** A one-shot timer for the batch's time, only while events wait. */
  private schedule(): void {
    if (this.timer || !this.cfg.on) return
    const due = this.batch.dueAt()
    if (due == null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, Math.max(0, due - this.now()))
    this.timer.unref()
  }

  /** Type the batch into the manager when it is due and the manager sits at its prompt; else its next free turn does. */
  private flush(): void {
    if (!this.cfg.on) return
    // A notice takes this free turn; the batch goes at the next.
    if (this.deliverNotices()) return
    const due = this.batch.dueAt()
    if (due == null) return
    if (due > this.now()) return this.schedule()
    const m = this.session()
    if (!m || !canDeliver(m, m.running)) return
    const since = this.batch.lastSent
    const events = this.batch.take((x) => stillTrue(x, this.sessions.find(x.id)), this.now())
    if (!events.length) return
    this.say(m, batchText(events, (id) => this.sessions.find(id), Number.isFinite(since) ? since : null), events, false)
  }

  private say(m: Session, text: string, events: ManagerEvent[], brief: boolean): void {
    this.sent.push({ at: this.now(), events: events.length, brief })
    if (this.sent.length > 50) this.sent.shift()
    this.sessions.say(m, text)
  }

  /**
   * Messages about no one session (daemon/usage.mts: a plan limit runs out soon), typed in at its next free turn.
   * One that waited half an hour (the manager was busy or off) is old news and goes unsent.
   */
  private notices: { at: number; text: string }[] = []
  tell(text: string): void {
    if (!this.cfg.on) return
    this.notices.push({ at: this.now(), text })
    this.deliverNotices()
  }

  private deliverNotices(): boolean {
    this.notices = this.notices.filter((n) => this.now() - n.at < 30 * 60_000)
    const m = this.session()
    if (!this.cfg.on || !this.notices.length || !m || !canDeliver(m, m.running)) return false
    this.say(m, this.notices.splice(0).map((n) => n.text).join('\n\n'), [], false)
    return true
  }

  /** The Brief button: a status report as a normal turn, at its next free turn. Waiting events go along. */
  async brief(): Promise<{ queued: boolean }> {
    if (!this.cfg.on) throw new Error('the manager is off; turn it on in Settings → Manager')
    await this.ensure()
    this.briefAsked = true
    return { queued: !this.deliverBrief() }
  }

  private deliverBrief(): boolean {
    const m = this.session()
    if (!this.briefAsked || !m || !canDeliver(m, m.running)) return false
    this.briefAsked = false
    const events = this.batch.take((x) => stillTrue(x, this.sessions.find(x.id)), this.now())
    this.say(m, briefText(events, (id) => this.sessions.find(id), !!this.soulNow), events, true)
    return true
  }

  // ---- Standing rules: no model, each off until the user turns it on, every action logged with its undo

  private marks(): Set<string> {
    return new Set(this.actions.map((a) => a.mark))
  }

  private ruleOn(id: RuleId): boolean {
    return this.cfg.on && this.cfg.rules[id]
  }

  /** The rules that look at one session: archive it once its PR is merged and it is idle, nudge it once when quiet. */
  private rules(s: Session): void {
    if (!this.cfg.on || !this.sessions.list().includes(s)) return
    // Auto first: its clean-up also removes the worktree, which the archive rule does not.
    if (this.auto.onSession(s)) return
    const marks = this.marks()
    const merged = this.ruleOn('archiveMerged') ? archiveDue(s, marks) : null
    if (merged) {
      const was = s.running
      this.act(s, 'archive')
      this.log({ rule: 'archiveMerged', what: `archived ${s.key ?? s.name}`, why: `PR #${s.pr!.number} was merged and the session was idle`, session: s.id, undo: 'unarchive', wasRunning: was, mark: merged })
      return
    }
    const quiet = this.ruleOn('nudgeStuck') ? nudgeDue(s, marks) : null
    // A menu the prompt reader missed: the nudge's Enter would answer it. It stays stuck, and the manager hears of it.
    if (quiet && !this.sessions.menuOnScreen(s)) {
      this.act(s, 'message', NUDGE_TEXT)
      this.log({ rule: 'nudgeStuck', what: `nudged ${s.key ?? s.name}`, why: s.stuck!.text, session: s.id, undo: null, mark: quiet })
    }
  }

  /**
   * The only way a rule touches a session. It archives or types a message, nothing else: no merge, no push, no
   * delete. It never types into a session that waits at a prompt, because the text would answer it.
   */
  private act(s: Session, what: 'archive' | 'message', text = ''): void {
    if (s.running && (s.ask || (what === 'message' && this.sessions.menuOnScreen(s)))) throw new Error(`${s.key ?? s.name} waits at a prompt; a rule never answers one`)
    if (what === 'archive') this.sessions.rename(s, undefined, undefined, true)
    else this.sessions.say(s, text, { unlessAsking: true })
  }

  /** `quiet`: the manager asked for it itself, so it is no news to it. */
  log(a: Omit<ManagerAction, 'id' | 'at'>, o: { quiet?: boolean } = {}): ManagerAction {
    const entry: ManagerAction = { id: shortId('a'), at: new Date(this.now()).toISOString(), ...a }
    this.actions.push(entry)
    if (this.actions.length > ACTIONS_MAX) this.actions.splice(0, this.actions.length - ACTIONS_MAX)
    void this.actionsFile.save()
    this.opts.told?.(entry, this.cfg.name)
    // It hears of it too, in its next batch: the user may ask it why.
    if (a.session && !o.quiet) this.hear([{ id: a.session, k: 'acted', at: this.now(), text: `${a.what} (${a.why})` }])
    return entry
  }

  /**
   * The board changed (the app's board feed): events for the batch, the tickets the column rule starts, and the
   * tickets Auto starts from what is in its column now (`present`; the app finds their folder).
   */
  board(changes: BoardChange[], present: BoardTicket[] = []): { start: { key: string; dir?: string; title: string; why: string; rule: 'ticketStart' | 'autoStart' }[] } {
    if (!this.cfg.on) return { start: [] }
    if (changes.length) this.hear(changes.map((c) => boardEvent(c, this.now())))
    const start: { key: string; dir?: string; title: string; why: string; rule: 'ticketStart' | 'autoStart' }[] = []
    if (this.ruleOn('ticketStart')) {
      const marks = this.marks()
      for (const c of changes) {
        if (!ticketStartDue(c, this.cfg.ticketColumn, this.sessions.list(), marks) || start.some((x) => x.key === c.key)) continue
        start.push({ key: c.key, dir: c.dir!, title: c.summary, why: `${c.key} was moved to ${c.column}`, rule: 'ticketStart' })
      }
    }
    for (const t of this.auto.board(present.filter((t) => !start.some((x) => x.key === t.key))))
      start.push({ key: t.key, title: t.summary, why: `${t.key} is in ${t.column}`, rule: 'autoStart' })
    return { start }
  }

  /** The app starts a ticket's session for the column rule: only while the rule is on, logged with stop-and-archive as undo. */
  async startByRule(req: Parameters<Sessions['start']>[0], why: string, rule = 'ticketStart'): Promise<Session | HeldStart> {
    if (rule === 'autoStart') {
      // Auto's own gate first: a start it refuses anyway costs no call.
      const held = this.auto.gate('start') ? null : await this.readFirst(req, why)
      if (held) return held
      return this.auto.start(req, why)
    }
    if (!this.ruleOn('ticketStart')) throw new Error('the manager\'s board rule is off')
    const key = req.key ?? ''
    if (!KEY.test(key)) throw new Error('a ticket key')
    const mark = `ticketStart:${key}`
    if (this.marks().has(mark)) throw new Error(`the rule started ${key} before`)
    const held = await this.readFirst(req, why)
    if (held) return held
    const s = await this.sessions.start(req)
    this.log({ rule: 'ticketStart', what: `started a session for ${key}`, why, session: s.id, undo: 'stop-archive', mark })
    return s
  }

  /**
   * A board start reads its ticket first. When it leaves questions open, nothing starts: one line in the log says
   * why, and a card on the manager's session opens New session with the questions. Otherwise the start takes the
   * check's pick (`checked`), so it costs one call.
   */
  private async readFirst(req: StartRequest, why: string): Promise<HeldStart | null> {
    const key = (req.key ?? '').toUpperCase()
    if (!this.opts.check || !KEY.test(key) || this.marks().has(`clarify:${key}`)) return null
    const c = await this.opts.check(req).catch(() => null)
    if (!c) return null
    if (!c.questions.length) {
      req.checked = c.id
      return null
    }
    this.auto.forget(key)
    this.log({ rule: 'clarify', what: `did not start ${key}`, why: `${why}; ${heldWhy(c.questions.length)}`, session: null, undo: null, mark: `clarify:${key}` })
    const m = this.session()
    const open = m?.proposals ?? []
    // The log line stays when there is no room for a card: the user sees the ticket was held either way.
    if (m && this.cfg.level !== 'observe' && open.length < MANAGER_PROPOSALS_MAX) {
      const p: Proposal = {
        id: shortId('p'),
        title: heldTitle(key),
        // The ticket skill reads the ticket itself; the answers go along as its words.
        brief: `/ticket ${key}`,
        dir: req.dir,
        project: null,
        at: new Date(this.now()).toISOString(),
        action: 'start',
        key,
        why: heldWhy(c.questions.length),
        questions: c.questions
      }
      this.sessions.update(m, { proposals: [...open, p] })
    }
    return { held: 'clarify', check: c.id, questions: c.questions }
  }

  /** Take an action back. The mark stays, so the rule does not do it again. */
  async undo(id: string): Promise<ManagerAction> {
    const a = this.actions.find((x) => x.id === id)
    if (!a) throw new Error('no such action')
    if (!a.undo) throw new Error('this one cannot be taken back')
    if (a.undone) throw new Error('taken back already')
    if (a.undo === 'groups') {
      // The groups as they were; a grouping touches no session.
      for (const g of a.groupsBefore ?? []) await this.opts.groups?.set(g.project, g.groups)
      a.undone = new Date(this.now()).toISOString()
      void this.actionsFile.save()
      return a
    }
    const s = a.session ? this.sessions.find(a.session) : undefined
    if (!s) throw new Error('that session is gone')
    if (a.undo === 'unarchive') {
      this.sessions.rename(s, undefined, undefined, false)
      // Its process may still be on its way out (running is still true then): resume waits for that.
      if (a.wasRunning) await this.sessions.resume(s)
    } else if (a.undo === 'model') {
      if (!(await this.opts.undoModel?.(s))) throw new Error('this one cannot be taken back')
    } else if (!(await this.auto.undo(a, s))) throw new Error('this one cannot be taken back')
    a.undone = new Date(this.now()).toISOString()
    void this.actionsFile.save()
    return a
  }

  // ---- Away brief: the user is back; a short brief, only when something happened

  /** The app says the user is back after being away since `since`. */
  away(since: number): { asked: boolean; why?: string } {
    const now = this.now()
    if (!awayDue({ since, now, awayMin: this.cfg.awayMin, on: this.cfg.on, happened: this.happened }))
      return { asked: false, why: !this.cfg.on || !this.cfg.awayMin ? 'off' : now - since < this.cfg.awayMin * 60_000 ? 'not away long enough' : 'nothing happened' }
    this.awayAsk = { since, at: now }
    this.deliverAway()
    return { asked: true }
  }

  private deliverAway(): boolean {
    const m = this.session()
    if (!this.awayAsk || !m || !canDeliver(m, m.running) || this.dailyTyped || this.onceBusy()) return false
    const ask = this.awayAsk
    this.awayAsk = null
    const events = this.batch.take((x) => stillTrue(x, this.sessions.find(x.id)), this.now())
    this.awayTyped = { since: ask.since, at: this.now() }
    this.sent.push({ at: this.now(), events: events.length, brief: true, away: true })
    if (this.sent.length > 50) this.sent.shift()
    this.sessions.say(m, awayText(ask.since, this.now(), events, (id) => this.sessions.find(id), !!this.soulNow))
    return true
  }

  /** Its answer to the away ask, once its turn ended with a reply newer than the ask: the card on its row. */
  private catchAway(m: Session): void {
    const t = this.awayTyped
    if (!t || m.status === 'working' || !m.last?.text || !m.last.at || Date.parse(m.last.at) < t.at - 1000) return
    this.awayTyped = null
    const at = m.last.at
    // Session.last is a one-line preview: the card wants its lines as written.
    void this.rawReply(m, m.last.text).then((text) => this.sessions.update(m, { awayBrief: { text: text.slice(0, 1200), at, since: new Date(t.since).toISOString() } }))
  }

  /** The usage board's plan alerts: Auto may hold sessions on those accounts; the closing line of the message. */
  limits(alerts: PlanAlert[]): string | null {
    return this.auto.limits(alerts)
  }

  // ---- Daily: the overview's data, and its plan in one turn of the manager

  private dailyFile(day: string): string {
    return join(this.dir, 'daily', `${day}.json`)
  }

  private async saveDaily(d: Daily): Promise<void> {
    await mkdir(join(this.dir, 'daily'), { recursive: true })
    await writeFile(this.dailyFile(d.day), JSON.stringify(d, null, 2))
  }

  /**
   * Today's overview: yesterday's part as built earlier today, or new (the first open of the day, or refresh); the
   * today part is read fresh on every open. A plan kept from earlier today stays; without one, the manager is asked
   * once if it is on.
   */
  async daily(tickets: DailyTicket[], refresh = false): Promise<Daily> {
    const day = dayWindow(this.now()).day
    if (this.dailyNow?.day !== day) {
      this.dailyNow = await readFile(this.dailyFile(day), 'utf8').then((t) => JSON.parse(t) as Daily, () => null)
      if (this.dailyNow && this.dailyNow.planState === 'asked' && !this.dailyAsk && !this.dailyTyped) this.dailyNow.planState = 'none'
    }
    const had = this.dailyNow
    if (!had || refresh) {
      const data = await this.dailyData.build(tickets)
      this.dailyNow = { ...data, plan: had?.plan ?? null, planState: had?.planState ?? 'none' }
    } else this.dailyNow = { ...had, today: this.dailyData.today(tickets.length ? tickets : had.today.tickets) }
    // The priorities last evening's report set (daemon/review-queue.mts) go into the plan's ask.
    this.dailyNow!.carried = (await this.opts.carried?.(this.dailyNow!.day).catch(() => [])) ?? []
    this.askPlan(false)
    // What Auto did on its own yesterday, from the log as it is now (an Undo since shows).
    this.dailyNow!.auto = this.auto.doneOn(this.dailyNow!.yesterday.day)
    await this.saveDaily(this.dailyNow!)
    return this.dailyNow!
  }

  /** Regenerate: the plan again, one more turn. */
  async dailyPlan(): Promise<Daily> {
    const d = this.dailyNow?.day === dayWindow(this.now()).day ? this.dailyNow : await this.daily([])
    this.askPlan(true)
    await this.saveDaily(d!)
    return d!
  }

  private askPlan(force: boolean): void {
    const d = this.dailyNow
    if (!d) return
    const on = this.cfg.on && !!this.session()
    if (!on) {
      if (!d.plan) d.planState = 'off'
      return
    }
    if (d.planState === 'off') d.planState = 'none'
    if (!planDue({ on, plan: d.plan, asked: d.planState === 'asked', force })) return
    d.planState = 'asked'
    this.dailyAsk = true
    this.deliverDaily()
  }

  private deliverDaily(): boolean {
    const m = this.session()
    const d = this.dailyNow
    if (!this.dailyAsk || !d || !m || !canDeliver(m, m.running) || this.awayTyped || this.dailyTyped || this.onceBusy()) return false
    this.dailyAsk = false
    this.dailyTyped = { day: d.day, at: this.now() }
    this.sent.push({ at: this.now(), events: 0, brief: true, daily: true })
    if (this.sent.length > 50) this.sent.shift()
    this.sessions.say(m, planAsk(d, !!this.soulNow))
    return true
  }

  /** Its answer to the plan ask, once its turn ended with a reply newer than the ask. */
  private catchDaily(m: Session): void {
    const t = this.dailyTyped
    if (!t || m.status === 'working' || !m.last?.text || !m.last.at || Date.parse(m.last.at) < t.at - 1000) return
    this.dailyTyped = null
    const d = this.dailyNow
    if (!d || d.day !== t.day) return
    const at = m.last.at
    void this.rawReply(m, m.last.text).then((text) => {
      d.plan = parsePlan(text, at)
      d.planState = 'none'
      return this.saveDaily(d)
    }).catch((e: Error) => console.error(`larp: manager: daily: ${e.message}`))
  }

  /**
   * One ask of another part of LARP (the end-of-day report): typed at its next free turn, never while the away or
   * Daily ask waits for its reply (replies are matched by time), and its reply handed back once. False when off.
   */
  ask(text: string, done: (reply: string, at: string) => void): boolean {
    if (!this.cfg.on || !this.session()) return false
    this.once = { text, done }
    this.deliverOnce()
    return true
  }

  /** The user wrote a soul: asks rank by it. */
  get soulOn(): boolean {
    return !!this.soulNow
  }

  /** The one-off ask is typed and its reply not in yet; after ONCE_MS without one (stopped, interrupted) it is given up. */
  private onceBusy(): boolean {
    if (this.onceTyped && this.now() - this.onceTyped.at > ONCE_MS) this.onceTyped = null
    return !!this.onceTyped
  }

  private deliverOnce(): boolean {
    const m = this.session()
    if (!this.once || !m || !canDeliver(m, m.running) || this.awayTyped || this.dailyTyped || this.onceBusy()) return false
    const o = this.once
    this.once = null
    this.onceTyped = { at: this.now(), done: o.done }
    this.sent.push({ at: this.now(), events: 0, brief: true })
    if (this.sent.length > 50) this.sent.shift()
    this.sessions.say(m, o.text)
    return true
  }

  private catchOnce(m: Session): void {
    const t = this.onceTyped
    if (!t || m.status === 'working' || !m.last?.text || !m.last.at || Date.parse(m.last.at) < t.at - 1000) return
    this.onceTyped = null
    const at = m.last.at
    void this.rawReply(m, m.last.text).then((text) => t.done(text, at)).catch((e: Error) => console.error(`larp: manager: ${e.message}`))
  }

  /** Its last reply as written (line breaks kept); the preview if the transcript cannot be read. */
  private async rawReply(m: Session, preview: string): Promise<string> {
    const r = await this.sessions.cli(m).lastReply(m, 4000).catch(() => null)
    return (r?.text ?? preview).trim()
  }

  // ---- CI: open PRs of live sessions, one gh call each (the PR lookup), slower while nothing changes

  private ciTargets(): Session[] {
    return this.sessions.list().filter((s) => watched(s) && s.running && (s.pr?.state === 'open' || s.pr?.state === 'draft'))
  }

  /** One timer for the next PR due, only while the manager is on and a live session has an open PR. */
  private scheduleCi(): void {
    if (this.ciTimer) clearTimeout(this.ciTimer)
    this.ciTimer = null
    if (!this.cfg.on) return
    const targets = this.ciTargets()
    const ids = new Set(targets.map((s) => s.id))
    for (const id of this.ci.keys()) if (!ids.has(id)) this.ci.delete(id)
    const now = this.now()
    for (const s of targets) if (!this.ci.has(s.id)) this.ci.set(s.id, { next: now + (this.opts.ciFirstMs ?? CI_FIRST_MS), gap: null, key: JSON.stringify(s.pr) })
    if (!this.ci.size) return
    const next = Math.min(...[...this.ci.values()].map((x) => x.next))
    this.ciTimer = setTimeout(() => void this.ciTick(), Math.max(0, next - now))
    this.ciTimer.unref()
  }

  private async ciTick(): Promise<void> {
    this.ciTimer = null
    if (this.ciBusy) return
    this.ciBusy = true
    try {
      for (const s of this.ciTargets()) {
        const st = this.ci.get(s.id)
        if (!st || st.next > this.now()) continue
        await this.sessions.refreshGit(s)
        const key = JSON.stringify(s.pr ?? null)
        const changed = key !== st.key
        st.gap = (this.opts.ciGap ?? ciGap)(st.gap, changed, s.pr?.ci?.state === 'pending')
        st.key = key
        st.next = this.now() + st.gap
      }
    } finally {
      this.ciBusy = false
      this.scheduleCi()
    }
  }

  /** When the CI poll asks next about each session (API and tests). */
  ciPlan(): { session: string; next: number; gap: number | null }[] {
    return [...this.ci].map(([session, x]) => ({ session, next: x.next, gap: x.gap }))
  }

  // ---- Costs: per project and day from the transcripts (an estimate at API prices)

  /** `accounts`: the same spend per account id and day, for the `usage` tool. */
  async costs(days = 7): Promise<{ days: string[]; projects: ProjectCost[]; total: Record<string, Tally>; accounts: Record<string, Record<string, Tally>> }> {
    const n = Math.max(1, Math.min(31, Math.round(days)))
    const now = this.now()
    const list = Array.from({ length: n }, (_, i) => dayOf(now - i * 86_400_000))
    const from = new Date(`${list[n - 1]}T00:00:00`).getTime()
    const projects = this.opts.projects?.() ?? []
    const all = this.sessions.list()
    const member = membership(all, projects)
    const byProject = new Map<string | null, ProjectCost>()
    const total: Record<string, Tally> = {}
    const accounts: Record<string, Record<string, Tally>> = {}
    for (const s of all) {
      if ((s.agent ?? 'claude') !== 'claude') continue
      const path = this.sessions.cli(s).transcriptPath(s)
      if (!path) continue
      const per = await this.ledger.session(path, from)
      if (!per.size) continue
      const pid = s.manager ? null : (member.get(s.id) ?? null)
      const p = byProject.get(pid) ?? { id: pid, name: pid ? (projects.find((x) => x.id === pid)?.name ?? pid) : 'Other', days: {}, budget: pid ? (this.cfg.budgets[pid] ?? null) : null }
      byProject.set(pid, p)
      for (const day of list) {
        const t = per.get(day)
        if (!t) continue
        addTally((p.days[day] ??= zero()), t)
        addTally((total[day] ??= zero()), t)
        if (s.account) addTally(((accounts[s.account] ??= {})[day] ??= zero()), t)
      }
    }
    const out = [...byProject.values()].filter((p) => Object.keys(p.days).length).sort((a, b) => (b.days[list[0]]?.usd ?? 0) - (a.days[list[0]]?.usd ?? 0))
    return { days: list, projects: out, total, accounts }
  }

  /** Transcripts grew: check the budgets soon, at most every two minutes, and only when one is set. */
  private budgetSoon(): void {
    if (!this.cfg.on || !Object.keys(this.cfg.budgets).length || this.budgetTimer) return
    const wait = Math.max(0, this.budgetAt + (this.opts.budgetEveryMs ?? BUDGET_EVERY) - this.now())
    this.budgetTimer = setTimeout(() => {
      this.budgetTimer = null
      this.budgetAt = this.now()
      void this.checkBudgets().catch((e: Error) => console.error(`larp: manager: budgets: ${e.message}`))
    }, wait)
    this.budgetTimer.unref()
  }

  private budgetTold = new Set<string>()

  async checkBudgets(): Promise<void> {
    if (!this.cfg.on || !Object.keys(this.cfg.budgets).length) return
    const c = await this.costs(1)
    const today = c.days[0]
    for (const p of budgetsPassed(c.projects, today, this.budgetTold)) {
      this.budgetTold.add(`${p.id}:${today}`)
      this.hear([{ id: `project:${p.id}`, k: 'budget', at: this.now(), text: `passed its daily budget: about $${p.usd.toFixed(2)} of $${p.budget.toFixed(2)} today (estimate at API prices)`, subject: 'project', name: p.name }])
    }
  }

  // ---- The soul: the user's own file; the manager reads it in its prompt and may only propose edits to it

  private get soulSent(): string {
    return join(this.dir, 'soul.sent.md')
  }

  /** What the manager's conversation got last (the prompt-submit hook copies the sent file here). */
  private get soulGiven(): string {
    return join(this.dir, 'soul.given.md')
  }

  /** The file as it is, or the template while there is none. */
  async readSoul(): Promise<{ raw: string; exists: boolean }> {
    const raw = await readFile(this.soulFile, 'utf8').catch(() => null)
    return raw === null ? { raw: await soulTemplate(), exists: false } : { raw, exists: true }
  }

  /** A soul file from the template, unless there is one (never overwritten). */
  async ensureSoul(): Promise<void> {
    await mkdir(dirname(this.soulFile), { recursive: true })
    await writeFile(this.soulFile, await soulTemplate(), { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EEXIST') throw e
    })
  }

  /** Read the file again; the text for the manager's next turn is written where its hook finds it. */
  async refreshSoul(): Promise<string> {
    const raw = await readFile(this.soulFile, 'utf8').catch(() => '')
    const soul = soulText(raw)
    this.soulNow = soul
    const update = soulUpdate(soul)
    await mkdir(this.dir, { recursive: true })
    if ((await readFile(this.soulSent, 'utf8').catch(() => null)) !== update) await writeFile(this.soulSent, update)
    return soul
  }

  /** The user writes the file in Settings or with Apply on a card. */
  async writeSoul(text: string): Promise<string> {
    if (text.length > SOUL_MAX) throw new Error(`soul: at most ${SOUL_MAX} characters`)
    await mkdir(dirname(this.soulFile), { recursive: true })
    await writeFile(this.soulFile, text)
    return this.refreshSoul()
  }

  /** Edits in the user's own editor count too: the folder is watched (no timer, no poll). */
  private watchSoul(): void {
    if (this.soulWatch) return
    try {
      const name = basename(this.soulFile)
      mkdirSync(dirname(this.soulFile), { recursive: true })
      this.soulWatch = watch(dirname(this.soulFile), (_e, f) => {
        if (f !== name || this.soulTimer) return
        this.soulTimer = setTimeout(() => {
          this.soulTimer = null
          void this.refreshSoul().catch(() => {})
        }, 150)
        this.soulTimer.unref()
      })
      this.soulWatch.unref()
      this.soulWatch.on('error', () => {
        this.soulWatch?.close()
        this.soulWatch = null
      })
    } catch (e) {
      // No watch: a save in Settings and every start still read the file.
      console.error(`larp: manager: soul: ${(e as Error).message}`)
    }
  }

  private async soulState(): Promise<{ path: string; text: string; exists: boolean; template: string; sent: string }> {
    const { raw, exists } = await this.readSoul()
    return { path: this.soulFile, text: raw, exists, template: await soulTemplate(), sent: this.soulNow }
  }

  // ---- Proposals

  /** The manager proposes something the user does with a click (propose). It does nothing itself. */
  async propose(m: Session, a: Record<string, unknown>): Promise<Proposal & { applied?: string }> {
    const str = (k: string): string => (typeof a[k] === 'string' ? (a[k] as string).trim() : '')
    const action = (str('action') || 'start') as ProposalAction
    if (!PROPOSAL_ACTIONS.includes(action)) throw new Error(`action: one of ${PROPOSAL_ACTIONS.join(', ')}`)
    if (this.cfg.level === 'observe') throw new Error('the level is Observe: keep it in your notes; the user turned cards off')
    const open = m.proposals ?? []
    if (open.length >= MANAGER_PROPOSALS_MAX) throw new Error(`at most ${MANAGER_PROPOSALS_MAX} open proposals; the user has not answered ${open.map((p) => `"${p.title}"`).join(', ')}`)
    const title = cut(oneLine(str('title')), TITLE_MAX)
    if (!title) throw new Error('title missing')
    const base = { id: shortId('p'), title, at: new Date(this.now()).toISOString(), action }
    let p: Proposal
    if (action === 'group') {
      if (!this.groups) throw new Error('no projects here')
      const { project, groups } = this.groups.plan(a)
      const why = cut(oneLine(str('why')), 300)
      if (!why) throw new Error('why missing: what the sessions in each group share')
      // At the Auto level a grouping is applied at once, logged with its Undo; else it is a card.
      if (!this.auto.gate('group')) {
        const r = await this.groups.apply(project.id, groups)
        if (!r) throw new Error('nothing left to group')
        this.log(
          { rule: 'autoGroup', what: r.text, why, session: null, undo: 'groups', mark: `autoGroup:${project.id}:${this.now()}`, auto: true, groupsBefore: [...r.before].map(([p, g]) => ({ project: p, groups: g })) },
          { quiet: true }
        )
        return { ...base, brief: '', dir: project.folders[0] ?? '', project: project.id, target: null, groups, why, applied: r.text }
      }
      p = { ...base, brief: '', dir: project.folders[0] ?? '', project: project.id, target: null, groups, why }
    } else if (action === 'soul') {
      // An edit of the user's soul for them to apply; the manager never writes the file.
      const text = str('text')
      const old = typeof a.old === 'string' && a.old.trim() ? a.old : ''
      const why = cut(oneLine(str('why')), 300)
      if (!text) throw new Error('text missing: the new text for the soul file')
      if (!why) throw new Error('why missing: what the user said or did that shows this preference')
      if (text.length > SOUL_EDIT_MAX || old.length > SOUL_EDIT_MAX) throw new Error(`text and old: at most ${SOUL_EDIT_MAX} characters each`)
      applySoulEdit((await this.readSoul()).raw, old, text)
      p = { ...base, brief: '', dir: dirname(this.soulFile), project: null, target: null, text, old, why }
    } else if (action === 'start') {
      const brief = str('brief')
      if (!brief) throw new Error('brief missing: the new session’s first prompt, complete and self-contained')
      if (brief.length > BRIEF_MAX) throw new Error(`brief: at most ${BRIEF_MAX} characters`)
      const ticket = str('ticket').toUpperCase()
      if (ticket && !KEY.test(ticket)) throw new Error('ticket: a key like ACME-123')
      const proj = str('project') ? this.opts.project?.(str('project')) : undefined
      const raw = str('dir')
      const dir = raw ? expand(raw, homedir()) : proj?.folders[0]
      if (!dir) throw new Error('give dir (a folder) or a project with a folder: the manager’s own folder is no place for work')
      if (!(await stat(dir).then((x) => x.isDirectory(), () => false))) throw new Error(`dir ${raw || dir} is not a folder`)
      p = { ...base, brief, dir, project: proj?.id ?? null, ...(ticket ? { key: ticket } : {}) }
    } else {
      const t = this.sessions.find(str('session'))
      if (!str('session') || !t) throw new Error('session: the id or key of the session it is about')
      if (t.manager) throw new Error('not about the manager itself')
      if (action === 'archive' && t.archived) throw new Error(`${t.key ?? t.name} is archived already`)
      if (action === 'archive' && t.running && t.status === 'working') throw new Error(`${t.key ?? t.name} is still working; propose archiving it once it is done`)
      if (action === 'automode' && ((t.agent ?? 'claude') !== 'claude' || !t.running)) throw new Error(`${t.key ?? t.name}: only a running Claude Code session has auto mode`)
      const text = action === 'message' ? str('text') : ''
      if (action === 'message' && !text) throw new Error('text missing: what to type into the session')
      if (text.length > MESSAGE_MAX) throw new Error(`text: at most ${MESSAGE_MAX} characters`)
      p = { ...base, brief: '', dir: t.dir, project: null, target: t.id, ...(text ? { text } : {}) }
    }
    this.sessions.update(m, { proposals: [...open, p] })
    return p
  }

  /**
   * The user clicked a proposal's button: message and archive happen here, open and start in the app (it shows the
   * session, or New session with the brief). A message never goes into a session that waits at a prompt: it would
   * answer it.
   */
  async run(m: Session, id: string): Promise<Session | null> {
    const p = (m.proposals ?? []).find((x) => x.id === id)
    if (!p) throw new Error('no such proposal')
    if (p.action === 'group') {
      // As things stand now: sessions archived or moved since the card came are left out.
      const r = this.groups && p.project ? await this.groups.apply(p.project, p.groups ?? []) : null
      this.drop(m, id)
      if (!r) throw new Error('nothing left to group: its sessions were archived or moved')
      this.opts.groups!.told(m, r.text, GroupWatch.undoSteps(r.before))
      return null
    }
    if (p.action === 'soul') {
      // Against the file as it is now: the user may have changed it since the card came.
      const { raw } = await this.readSoul()
      await this.writeSoul(applySoulEdit(raw, p.old ?? '', p.text ?? ''))
      this.drop(m, id)
      return null
    }
    const t = p.target ? this.sessions.find(p.target) : undefined
    if (p.target && !t) {
      this.drop(m, id)
      throw new Error('that session is gone')
    }
    if (p.action === 'message' && t) {
      if (t.running && (t.ask || this.sessions.menuOnScreen(t))) throw new Error(`${t.key ?? t.name} waits at a prompt: answer it first`)
      if (!t.running) await this.sessions.resume(t)
      this.sessions.cancelSelfArchive(t)
      this.sessions.say(t, p.text ?? '', { unlessAsking: true })
    } else if (p.action === 'archive' && t) this.sessions.rename(t, undefined, undefined, true)
    else if (p.action === 'automode' && t) {
      // The user's click switches Claude Code's own permission mode; LARP never does it on its own.
      if (!(await this.sessions.cycleMode(t, 'auto'))) throw new Error(`${t.key ?? t.name} did not reach auto mode (a prompt is up, or this session does not offer it)`)
    }
    this.drop(m, id)
    return t ?? null
  }

  private drop(m: Session, id: string): void {
    this.sessions.update(m, { proposals: (m.proposals ?? []).filter((x) => x.id !== id) })
  }

  // ---- Routes under /manager

  async http(rest: string[], method: string, body: () => Promise<Record<string, unknown>>, from: From): Promise<Http> {
    const [what, id, sub] = rest
    const m = this.session()
    const mine = !!from.caller?.manager
    if (!what && method === 'GET')
      return {
        code: 200,
        data: { config: this.cfg, session: m?.id ?? null, pending: this.batch.size, dueAt: this.batch.dueAt(), sent: this.sent, notes: this.notesFile }
      }
    if (what === 'inbox' && method === 'GET') return { code: 200, data: inboxOf(this.sessions.list()) }
    if (what === 'brief' && method === 'POST') {
      if (!from.app) return { code: 403, data: { error: 'only the user asks for a brief' } }
      return { code: 200, data: await this.brief() }
    }
    if (what === 'board' && method === 'POST') {
      if (!from.app) return { code: 403, data: { error: 'only the app reports the board' } }
      const b = await body()
      const present = Array.isArray(b.present) ? (b.present as BoardTicket[]).filter((t) => t && typeof t.key === 'string' && KEY.test(t.key) && typeof t.column === 'string' && typeof t.summary === 'string' && typeof t.tracker === 'string') : []
      return { code: 200, data: this.board(Array.isArray(b.changes) ? (b.changes as BoardChange[]).filter(validChange) : [], present) }
    }
    if (what === 'daily' && method === 'POST' && !id) {
      if (!from.app) return { code: 403, data: { error: 'only the app opens the Daily overview' } }
      const b = await body()
      const tickets = Array.isArray(b.tickets) ? (b.tickets as DailyTicket[]).filter((t) => t && typeof t.key === 'string' && typeof t.summary === 'string') : []
      return { code: 200, data: await this.daily(tickets, b.refresh === true) }
    }
    if (what === 'daily' && id === 'plan' && method === 'POST') {
      if (!from.app) return { code: 403, data: { error: 'only the user asks for a new plan' } }
      return { code: 200, data: await this.dailyPlan() }
    }
    if (what === 'daily' && method === 'GET' && (from.app || mine)) return { code: 200, data: this.dailyNow }
    if (what === 'away' && method === 'POST') {
      if (!from.app) return { code: 403, data: { error: 'only the app says the user is back' } }
      const b = await body()
      return { code: 200, data: this.away(typeof b.since === 'number' ? b.since : this.now()) }
    }
    if (what === 'away' && method === 'DELETE') {
      if (!from.app) return { code: 403, data: { error: 'only the user dismisses it' } }
      if (m?.awayBrief) this.sessions.update(m, { awayBrief: null })
      return { code: 200, data: {} }
    }
    if (what === 'actions' && !id && method === 'GET' && (from.app || mine)) return { code: 200, data: [...this.actions].reverse() }
    if (what === 'actions' && id && sub === 'undo' && method === 'POST') {
      if (!from.app) return { code: 403, data: { error: 'only the user takes an action back' } }
      return { code: 200, data: await this.undo(decodeURIComponent(id)) }
    }
    if (what === 'auto' && !id && method === 'GET' && (from.app || mine)) return { code: 200, data: { level: this.cfg.level, active: this.auto.active(), state: this.auto.state(), text: this.auto.levelText() } }
    if (what === 'auto' && id === 'pause' && method === 'POST') {
      // The Pause button is the user's: the manager cannot pause or resume itself.
      if (!from.app) return { code: 403, data: { error: 'only the user pauses or resumes Auto' } }
      const b = await body()
      if (typeof b.paused !== 'boolean') return { code: 400, data: { error: 'paused: true or false' } }
      return { code: 200, data: await this.auto.setPaused(b.paused) }
    }
    if (what === 'costs' && method === 'GET' && (from.app || mine)) return { code: 200, data: await this.costs(Number(id) || 7) }
    if (what === 'ci' && method === 'GET') return { code: 200, data: this.ciPlan() }
    if (what === 'proposals' && id && sub === 'run' && method === 'POST') {
      if (!from.app) return { code: 403, data: { error: 'only the user runs a proposal' } }
      if (!m) return { code: 404, data: { error: 'no manager' } }
      return { code: 200, data: await this.run(m, decodeURIComponent(id)) }
    }
    // The soul: only the user writes it (Settings, Apply on a card); the manager has no way to.
    if (what === 'soul') {
      if (!from.app) return { code: 403, data: { error: 'only the user writes the soul' } }
      if (!id && method === 'GET') return { code: 200, data: await this.soulState() }
      if (!id && method === 'PUT') {
        const b = await body()
        if (typeof b.text !== 'string') return { code: 400, data: { error: 'text: the whole file' } }
        if (b.text.length > SOUL_MAX) return { code: 400, data: { error: `soul: at most ${SOUL_MAX} characters` } }
        await this.writeSoul(b.text)
        return { code: 200, data: await this.soulState() }
      }
      if (id === 'file' && method === 'POST') {
        await this.ensureSoul()
        return { code: 200, data: { path: this.soulFile } }
      }
      return { code: 404, data: { error: 'not found' } }
    }
    // The manager's own tools.
    if (!mine || !m || from.caller!.id !== m.id) return { code: 403, data: { error: 'only the manager has these tools' } }
    if (what === 'facts' && id && method === 'GET') {
      const s = this.sessions.find(decodeURIComponent(id))
      if (!s) return { code: 404, data: { error: 'no such session' } }
      return { code: 200, data: { session: s.key ?? s.name, ...(await this.sessions.facts(s)) } }
    }
    if (what === 'notes' && method === 'GET') return { code: 200, data: { text: await readFile(this.notesFile, 'utf8').catch(() => '') } }
    if (what === 'notes' && method === 'PUT') {
      const b = await body()
      const text = typeof b.text === 'string' ? b.text : ''
      if (text.length > NOTES_MAX) return { code: 400, data: { error: `notes: at most ${NOTES_MAX} characters; drop what is out of date` } }
      await mkdir(this.dir, { recursive: true })
      await writeFile(this.notesFile, text)
      return { code: 200, data: { saved: text.length } }
    }
    if (what === 'propose' && method === 'POST') return { code: 200, data: await this.propose(m, await body()) }
    if (what === 'act' && method === 'POST') return { code: 200, data: await this.auto.act(await body()) }
    return { code: 404, data: { error: 'not found' } }
  }
}
