// The manager: one optional session that watches all the others and suggests what to do next. What is pure about
// it lives here, so the daemon (daemon/manager.mts), its MCP tools (daemon/manager-mcp.mts) and the app agree on it:
// its settings, the events it hears of and how they are batched, the stuck rules, the inbox and its proposals.
// No node: imports: the renderer loads it too.
import type { CiState, Session, TranscriptItem } from './protocol.ts'
import { cleanReport } from './subsessions.mts'
import { errorLine, failedExit } from './exit.mts'
import { endedBlocked } from './blocked.mts'
import { AWAY_ASK, AWAY_MORE, BATCH_END, BATCH_GUARD, BRIEF_ASK, BRIEF_MORE, FALLBACK_HEAD, MANAGER_PREFIX, REVIEW_END, REVIEW_QUEUED } from './manager-text.mts'
import { askId, AUTO_DEFAULTS, type AutoConfig, isLevel, type Level, parseAuto, patchAuto } from './manager-auto.mts'

// ---- Settings (config.json `manager`)

export interface ManagerConfig {
  /** Off by default: no session, no events, no cost. */
  on: boolean
  /** The model alias and effort its Claude Code runs with. */
  model: string
  effort: string
  /** At most one message about other sessions per this many minutes. */
  everyMin: number
  /** A working session with nothing new in its transcript for this long is marked stuck (0: never). */
  stuckMin: number
  /** The same failed tool result this many times in a row marks a session stuck (0: never). */
  errorRepeat: number
  /** What it is called and shown as: its session's name (a rename of the session changes it too) and a lucide icon. */
  name: string
  icon: ManagerIcon
  /** Standing rules: what the manager does without a card. Each is off until the user turns it on. */
  rules: Record<RuleId, boolean>
  /** ticketStart: the board column (its name) a ticket is moved into to get a session. */
  ticketColumn: string
  /** Back after this many minutes away (window unfocused, screen locked), the manager writes a short brief (0: never). */
  awayMin: number
  /** A daily budget in dollars per project id (an estimate at API prices); passing it is an event. */
  budgets: Record<string, number>
  /** The first start of the app on a day opens the Daily tab. */
  dailyOnStart: boolean
  /** Observe, Suggest (the default) or Auto (shared/manager-auto.mts), and what Auto may do. */
  level: Level
  auto: AutoConfig
}

// ---- Standing rules ("act" level): each off by default, none answers a prompt, merges, pushes or deletes

export type RuleId = 'archiveMerged' | 'nudgeStuck' | 'ticketStart'
export const RULES: { id: RuleId; label: string; text: string }[] = [
  { id: 'archiveMerged', label: 'Archive merged sessions', text: 'A session whose PR was merged and that sits idle is archived.' },
  { id: 'nudgeStuck', label: 'Nudge quiet sessions', text: 'A session marked stuck with no output gets one short message asking what blocks it.' },
  { id: 'ticketStart', label: 'Start sessions from the board', text: 'A ticket moved into the column below gets a session in its own worktree.' }
]
const RULE_IDS = RULES.map((r) => r.id)
const NO_RULES: Record<RuleId, boolean> = { archiveMerged: false, nudgeStuck: false, ticketStart: false }
export const COLUMN_MAX = 60
export const BUDGET_MAX = 10_000

/** The icons the user can pick for it (lucide names; the renderer maps them to components). */
export const MANAGER_ICONS = ['compass', 'radar', 'telescope', 'binoculars', 'tower-control', 'crown', 'bot', 'brain', 'bird', 'feather', 'rocket', 'anchor'] as const
export type ManagerIcon = (typeof MANAGER_ICONS)[number]
export const NAME_MAX = 40
/** A name it can have: trimmed, one line, 1 to 40 characters; null when there is none left. */
export function managerName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const n = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return n && n.length <= NAME_MAX ? n : null
}
const isIcon = (v: unknown): v is ManagerIcon => MANAGER_ICONS.includes(v as ManagerIcon)

export const MANAGER_DEFAULTS: ManagerConfig = {
  on: false,
  model: 'opus',
  effort: 'medium',
  everyMin: 5,
  stuckMin: 15,
  errorRepeat: 3,
  name: 'Manager',
  icon: 'compass',
  rules: NO_RULES,
  ticketColumn: '',
  awayMin: 20,
  budgets: {},
  dailyOnStart: false,
  level: 'suggest',
  auto: AUTO_DEFAULTS
}
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const MODEL = /^[\w[\]-]+$/

const int = (v: unknown, min: number, max: number): number | null => {
  const n = Math.round(Number(v))
  return typeof v === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null
}
const column = (v: unknown): string | null => (typeof v === 'string' && v.trim().length <= COLUMN_MAX ? v.trim() : null)
const rulesOf = (v: unknown): Record<RuleId, boolean> => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  return Object.fromEntries(RULE_IDS.map((id) => [id, r[id] === true])) as Record<RuleId, boolean>
}
const budgetsOf = (v: unknown): Record<string, number> => {
  const r = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  return Object.fromEntries(Object.entries(r).filter(([, x]) => typeof x === 'number' && x > 0 && x <= BUDGET_MAX)) as Record<string, number>
}

/** config.json's `manager`, with the defaults for what is missing or broken. */
export function parseManagerConfig(raw: unknown): ManagerConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    on: r.on === true,
    model: typeof r.model === 'string' && MODEL.test(r.model) ? r.model : MANAGER_DEFAULTS.model,
    effort: EFFORTS.includes(r.effort as (typeof EFFORTS)[number]) ? (r.effort as string) : MANAGER_DEFAULTS.effort,
    everyMin: int(r.everyMin, 1, 240) ?? MANAGER_DEFAULTS.everyMin,
    stuckMin: int(r.stuckMin, 0, 24 * 60) ?? MANAGER_DEFAULTS.stuckMin,
    errorRepeat: int(r.errorRepeat, 0, 50) ?? MANAGER_DEFAULTS.errorRepeat,
    name: managerName(r.name) ?? MANAGER_DEFAULTS.name,
    icon: isIcon(r.icon) ? r.icon : MANAGER_DEFAULTS.icon,
    rules: rulesOf(r.rules),
    ticketColumn: column(r.ticketColumn) ?? '',
    awayMin: int(r.awayMin, 0, 24 * 60) ?? MANAGER_DEFAULTS.awayMin,
    budgets: budgetsOf(r.budgets),
    dailyOnStart: r.dailyOnStart === true,
    level: isLevel(r.level) ? r.level : MANAGER_DEFAULTS.level,
    auto: parseAuto(r.auto)
  }
}

/** A change from the settings; throws on a value it cannot take. */
export function patchManagerConfig(old: ManagerConfig, patch: unknown): ManagerConfig {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('manager: an object')
  const p = patch as Record<string, unknown>
  const next = { ...old }
  if ('on' in p) {
    if (typeof p.on !== 'boolean') throw new Error('manager.on: true or false')
    next.on = p.on
  }
  if ('dailyOnStart' in p) {
    if (typeof p.dailyOnStart !== 'boolean') throw new Error('manager.dailyOnStart: true or false')
    next.dailyOnStart = p.dailyOnStart
  }
  if ('model' in p) {
    if (typeof p.model !== 'string' || !MODEL.test(p.model)) throw new Error('manager.model: a model alias like opus')
    next.model = p.model
  }
  if ('effort' in p) {
    if (!EFFORTS.includes(p.effort as (typeof EFFORTS)[number])) throw new Error(`manager.effort: one of ${EFFORTS.join(', ')}`)
    next.effort = p.effort as string
  }
  for (const [k, min, max] of [['everyMin', 1, 240], ['stuckMin', 0, 24 * 60], ['errorRepeat', 0, 50], ['awayMin', 0, 24 * 60]] as const) {
    if (!(k in p)) continue
    const n = int(p[k], min, max)
    if (n == null) throw new Error(`manager.${k}: a whole number from ${min} to ${max}`)
    next[k] = n
  }
  if ('name' in p) {
    const n = managerName(p.name)
    if (!n) throw new Error(`manager.name: 1 to ${NAME_MAX} characters on one line`)
    next.name = n
  }
  if ('icon' in p) {
    if (!isIcon(p.icon)) throw new Error(`manager.icon: one of ${MANAGER_ICONS.join(', ')}`)
    next.icon = p.icon
  }
  if ('rules' in p) {
    const r = p.rules
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error('manager.rules: an object of rule ids to true or false')
    const next2 = { ...next.rules }
    for (const [k, v] of Object.entries(r)) {
      if (!RULE_IDS.includes(k as RuleId)) throw new Error(`manager.rules: no rule ${k}; one of ${RULE_IDS.join(', ')}`)
      if (typeof v !== 'boolean') throw new Error(`manager.rules.${k}: true or false`)
      next2[k as RuleId] = v
    }
    next.rules = next2
  }
  if ('ticketColumn' in p) {
    const c = column(p.ticketColumn)
    if (c == null) throw new Error(`manager.ticketColumn: a column name of at most ${COLUMN_MAX} characters`)
    next.ticketColumn = c
  }
  if ('budgets' in p) {
    const b = p.budgets
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('manager.budgets: an object of project ids to dollars a day')
    const out = { ...next.budgets }
    for (const [k, v] of Object.entries(b)) {
      // null or 0 takes a project's budget away.
      if (v === null || v === 0) delete out[k]
      else if (typeof v === 'number' && v > 0 && v <= BUDGET_MAX) out[k] = Math.round(v * 100) / 100
      else throw new Error(`manager.budgets.${k}: dollars a day, above 0 and at most ${BUDGET_MAX}`)
    }
    next.budgets = out
  }
  if ('level' in p || 'auto' in p) Object.assign(next, patchAuto(next, p))
  return next
}

// ---- Stuck sessions (the daemon decides, no model)

export type StuckKind = 'quiet' | 'errors' | 'context'
export interface Stuck {
  k: StuckKind
  /** One line for the row's mark and the manager. */
  text: string
  /** Since when: the last activity (quiet), the first of the errors, or the check that found the context full. */
  since: string
}

/** The context a session works with, as the composer's meter shows it (ComposerMenus.tsx): its compaction point. */
export function contextLimit(s: Pick<Session, 'live' | 'compactAt' | 'agent'>): number | null {
  const w = s.live?.window ?? 0
  if (!w) return null
  if ((s.agent ?? 'claude') !== 'claude') return w
  return Math.min(w, s.compactAt ?? (w >= 1_000_000 ? 400_000 : w))
}

/** What the daemon saw of a session's transcript: when something last came, and the failed result it repeats. */
export interface Activity {
  at: number
  errors: { text: string; n: number; since: number } | null
}

/** A failed tool result as a key: the same failure with another timestamp or path in it still counts as the same. */
export const errorKey = (text: string): string =>
  text
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)

/** Results that came in, in order: a run of the same failure grows, anything else ends it. Old items (history) count only when `fresh`. */
export function stepErrors(run: Activity['errors'], items: TranscriptItem[], now: number, fresh: (at: string) => boolean = () => true): Activity['errors'] {
  let r = run
  for (const i of items) {
    if (i.k !== 'result' || !fresh(i.at)) continue
    if (i.ok) {
      r = null
      continue
    }
    const key = errorKey(i.text)
    r = r && r.text === key ? { ...r, n: r.n + 1 } : { text: key, n: 1, since: now }
  }
  return r
}

type StuckFacts = Pick<Session, 'status' | 'running' | 'archived' | 'agents' | 'waitsOn' | 'live' | 'compactAt' | 'agent' | 'statusAt'>

/**
 * Whether a session looks stuck, and why. Only a running session at work can be quiet or loop on an error; one
 * whose subagents work on writes into their files, not its own, so it is never quiet. Context counts for any
 * running session.
 */
export function stuckOf(s: StuckFacts, act: Activity | undefined, now: number, cfg: Pick<ManagerConfig, 'stuckMin' | 'errorRepeat'>): { k: StuckKind; text: string; since: number } | null {
  if (!s.running || s.archived) return null
  const working = s.status === 'working'
  if (working && cfg.errorRepeat > 0 && act?.errors && act.errors.n >= cfg.errorRepeat)
    return { k: 'errors', text: `the same error ${act.errors.n} times: ${cut(act.errors.text, 90)}`, since: act.errors.since }
  if (working && cfg.stuckMin > 0 && !(s.agents ?? 0)) {
    const last = Math.max(act?.at ?? 0, s.statusAt ? Date.parse(s.statusAt) : 0)
    if (last && now - last >= cfg.stuckMin * 60_000) return { k: 'quiet', text: `working, nothing new for ${cfg.stuckMin}+ min`, since: last }
  }
  const limit = contextLimit(s)
  const used = s.live?.context ?? 0
  if (limit && used / limit > 0.9) return { k: 'context', text: `context ${Math.min(100, Math.round((100 * used) / limit))} % full`, since: now }
  return null
}

/** The same mark as before: no new event, no update. */
export const sameStuck = (a: Pick<Stuck, 'k' | 'text'> | null | undefined, b: Pick<Stuck, 'k' | 'text'> | null | undefined): boolean =>
  (a?.k ?? null) === (b?.k ?? null) && (a?.text ?? null) === (b?.text ?? null)

// ---- Events about other sessions, and their batches

export type EventKind = 'finished' | 'asks' | 'stuck' | 'blocked' | 'pr' | 'exited' | 'ci' | 'ticket' | 'budget' | 'acted' | 'review' | 'groups'
export interface ManagerEvent {
  /** What it is about: a session id; a ticket (`ticket:<tracker>:<key>`) or a project (`project:<id>`) with `subject`. */
  id: string
  k: EventKind
  at: number
  /** What it was when it happened (a prompt's title, a PR's state); a finished turn's answer is read when it is sent. */
  text: string
  /** Not about a session: the board's ticket or a project. `name` is what the line calls it. */
  subject?: 'ticket' | 'project'
  name?: string
}

/** What a session looked like when the manager last saw it. */
export interface Snap {
  status: Session['status']
  running: boolean
  ask: string | null
  stuck: string | null
  /** The newest call auto mode blocked in its turn, once the turn ended (shared/blocked.mts). */
  blocked?: string | null
  pr: string | null
  exited: boolean
  /** Its PR's CI: passed, failed or pending; null before the first reading. */
  ci?: CiState['state'] | null
}

/** "Destructive or Unwanted Actions: git push --force origin main" for a turn that ended with a block. */
const blockedText = (s: Session): string | null => {
  const b = endedBlocked(s)
  return b ? `${b.category}: ${b.command}${b.count > 1 ? ` (and ${b.count - 1} more)` : ''}` : null
}
const askText = (a: Session['ask']): string | null => (a ? [a.title, a.question ?? a.detail].filter(Boolean).join(' · ') || 'a prompt' : null)
const prText = (pr: Session['pr']): string | null => (pr ? `PR #${pr.number} ${pr.state}` : null)

export const snapOf = (s: Session): Snap => ({
  status: s.status,
  running: s.running,
  ask: askText(s.ask),
  stuck: s.stuck ? `${s.stuck.k}:${s.stuck.text}` : null,
  blocked: blockedText(s),
  pr: prText(s.pr),
  exited: !s.running && failedExit(s.exit),
  ci: s.pr?.ci?.state ?? null
})

/** Whether the manager hears about this session at all: not itself, nothing archived. */
export const watched = (s: Pick<Session, 'manager' | 'archived'>): boolean => !s.manager && !s.archived

/** One line on a PR's CI turning red or green. */
export const ciText = (ci: CiState): string => (ci.state === 'failed' ? `CI failed${ci.failing.length ? `: ${ci.failing.slice(0, 5).join(', ')}` : ''}` : 'CI green')

/**
 * What changed since the last look. A session seen for the first time brings nothing (the daemon's start, a new
 * session). A helper's finished turn goes to its lead, not here. CI counts once it turns red or green from an
 * earlier reading: the first reading after a start is not news.
 */
export function eventsOf(prev: Snap | undefined, s: Session, now: number): ManagerEvent[] {
  if (!prev || !watched(s)) return []
  const cur = snapOf(s)
  const out: ManagerEvent[] = []
  const ev = (k: EventKind, text: string): number => out.push({ id: s.id, k, at: now, text })
  // A turn a background event started (a Monitor event, a finished command) is no news: one can end every few seconds.
  if (prev.status === 'working' && cur.status === 'waiting' && s.running && !s.parent && !s.wake) ev('finished', '')
  if (cur.ask && cur.ask !== prev.ask) ev('asks', cur.ask)
  if (s.stuck && cur.stuck !== prev.stuck) ev('stuck', s.stuck.text)
  if (cur.blocked && cur.blocked !== (prev.blocked ?? null)) ev('blocked', cur.blocked)
  if (cur.pr && cur.pr !== prev.pr) ev('pr', cur.pr)
  if (cur.exited && !prev.exited) ev('exited', s.exit ? `ended with code ${s.exit.code ?? 'signal'}${errorLine(s.exit.lines) ? `: ${errorLine(s.exit.lines)}` : ''}` : 'ended')
  if (prev.ci && cur.ci !== prev.ci && (cur.ci === 'failed' || cur.ci === 'passed') && s.pr?.ci) ev('ci', ciText(s.pr.ci))
  return out
}

/** An event still worth a line when the batch goes out: a prompt answered or a mark gone in the meantime is not. */
export function stillTrue(e: ManagerEvent, s: Session | undefined): boolean {
  if (e.subject) return true
  if (!s || !watched(s)) return false
  switch (e.k) {
    case 'finished':
      return !(s.running && s.status === 'working')
    case 'asks':
      return !!s.ask && s.running
    case 'stuck':
      return !!s.stuck
    case 'blocked':
      return !!endedBlocked(s)
    case 'exited':
      return !s.running
    case 'review':
      // Back at work (the user wrote to it): the card left the queue.
      return !(s.running && s.status === 'working' && !s.wake)
    default:
      return true
  }
}

/** Kinds whose events about one thing add up into one line ("CI failed: lint, then CI green") instead of replacing it. */
const ADD_UP = new Set<EventKind>(['ci', 'ticket', 'acted'])

/**
 * Events wait here until the batch goes out: at most one batch per `everyMs`, and the first after a quiet time
 * `gatherMs` after its first event, so a burst goes out as one message. One line per session and kind: a newer
 * event replaces an older one, or adds to it for CI, tickets and rule actions. Nothing pending means no timer
 * and no message.
 */
export class Batcher {
  private pending = new Map<string, ManagerEvent>()
  lastSent = -Infinity
  everyMs: number
  readonly gatherMs: number
  constructor(everyMs: number, gatherMs = 20_000) {
    this.everyMs = everyMs
    this.gatherMs = gatherMs
  }
  add(events: ManagerEvent[]): void {
    for (const e of events) {
      const key = `${e.id}:${e.k}`
      const was = this.pending.get(key)
      this.pending.delete(key)
      this.pending.set(key, was && ADD_UP.has(e.k) && was.text !== e.text ? { ...e, at: was.at, text: `${was.text}, then ${e.text}` } : e)
    }
  }
  get size(): number {
    return this.pending.size
  }
  /** When the batch may go out (epoch ms), or null when nothing waits. */
  dueAt(): number | null {
    if (!this.pending.size) return null
    const first = Math.min(...[...this.pending.values()].map((e) => e.at))
    return Math.max(this.lastSent + this.everyMs, first + this.gatherMs)
  }
  /** The events still true, oldest first; the batch is empty after. Counts as sent only when one is left. */
  take(valid: (e: ManagerEvent) => boolean, now: number): ManagerEvent[] {
    const out = [...this.pending.values()].filter(valid).sort((a, b) => a.at - b.at)
    this.pending.clear()
    if (out.length) this.lastSent = now
    return out
  }
  /** Drop what is pending (the manager went off). */
  clear(): void {
    this.pending.clear()
  }
}

export { MANAGER_PREFIX, BATCH_GUARD, BATCH_END, BRIEF_ASK, BRIEF_MORE, AWAY_ASK, AWAY_MORE, DAILY_ASK, LIMIT_HEAD, FALLBACK_HEAD } from './manager-text.mts'
/** How much of a session's last answer a batch quotes. read_session has the rest. */
export const LAST_MAX = 220

const cut = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
/** Words from a session as one quoted line: no control characters, no line breaks, double quotes made single. */
export const quote = (t: string, n: number): string => `"${cleanReport(t, Infinity).replace(/\s+/g, ' ').replace(/"/g, "'").slice(0, n).trim()}${t.length > n ? '…' : ''}"`
const label = (s: Pick<Session, 'id' | 'key' | 'name'>): string => `${quote(s.key && s.key !== s.name ? `${s.key} ${s.name}` : s.name, 80)} (${s.id})`

function line(e: ManagerEvent, s: Session | undefined): string | null {
  if (e.subject === 'ticket') return `- Ticket ${quote(e.name ?? e.id, 120)}: ${quote(e.text, 160)}`
  if (e.subject === 'project') return `- Project ${quote(e.name ?? e.id, 80)} ${e.text}`
  if (!s) return null
  switch (e.k) {
    case 'finished':
      return `- ${label(s)} finished its turn${s.last?.text ? `: ${quote(s.last.text, LAST_MAX)}` : '.'}`
    case 'asks': {
      // The kind decides what Auto may do: only a question has an id to answer by.
      const a = s.ask
      const q = a?.kind === 'question' ? `a question${a.multi ? ' (several answers)' : ''}, ask ${askId(a)}${a.options?.length ? `, options ${a.options.map((o) => quote(o, 60)).join(' | ')}` : ''}` : a?.kind ? `a ${a.kind} prompt` : null
      return `- ${label(s)} waits for the user${q ? ` (${q})` : ''}: ${quote(e.text, 160)}`
    }
    case 'stuck':
      return `- ${label(s)} looks stuck: ${quote(s.stuck?.text ?? e.text, 160)}`
    case 'blocked':
      // The user reviews it in the session; nothing the manager can do approves it.
      return `- ${label(s)} was blocked by auto mode: ${quote(e.text, 200)}`
    case 'pr':
      return `- ${label(s)}: ${e.text}`
    case 'exited':
      return `- ${label(s)} stopped: ${quote(e.text, 160)}`
    case 'ci':
      return `- ${label(s)}: ${e.text}`
    case 'acted':
      return `- LARP acted on ${label(s)} by a rule the user set: ${e.text}`
    case 'review':
      return `- ${label(s)} ${REVIEW_QUEUED} ${e.text}. ${REVIEW_END}`
    default:
      return `- ${label(s)}: ${e.text}`
  }
}

const lines = (events: ManagerEvent[], find: (id: string) => Session | undefined): string[] => events.flatMap((e) => line(e, e.subject ? undefined : find(e.id)) ?? [])

const hhmm = (ms: number): string => new Date(ms).toTimeString().slice(0, 5)

/** The message one batch becomes. */
export function batchText(events: ManagerEvent[], find: (id: string) => Session | undefined, since: number | null): string {
  const ls = lines(events, find)
  const n = ls.length
  const head = `${MANAGER_PREFIX} ${n} ${n === 1 ? 'change' : 'changes'}${since != null && Number.isFinite(since) ? ` since ${hhmm(since)}` : ''}. ${BATCH_GUARD}`
  return [head, ...ls, BATCH_END].join('\n')
}

/** Added to a brief or plan ask when the user wrote a soul: what comes first is what it says matters. */
export const SOUL_ORDER = ' Rank by what the user’s soul says matters.'

/** What the Brief button types into the manager; pending events ride along, so they cost no turn of their own. */
export function briefText(events: ManagerEvent[], find: (id: string) => Session | undefined, soul = false): string {
  const ask = `${MANAGER_PREFIX} ${BRIEF_ASK} what waits on them (inbox), which sessions finished with results, which look stuck, which PRs are green or red (session_facts). Short, most urgent first, with the session names.${soul ? SOUL_ORDER : ''}`
  if (!events.length) return ask
  return `${ask}\n${BRIEF_MORE}\n${lines(events, find).join('\n')}`
}

/** What LARP types into the manager when the user is back after a while away; waiting events ride along. */
export function awayText(since: number, now: number, events: ManagerEvent[], find: (id: string) => Session | undefined, soul = false): string {
  const min = Math.max(1, Math.round((now - since) / 60_000))
  const ask = `${MANAGER_PREFIX} ${AWAY_ASK} ${min} min away (since ${hhmm(since)}). Write them a brief of at most five short lines: what happened since then that they should know or decide, most urgent first, with session names. Plain lines, no heading. LARP shows your answer as a card.${soul ? SOUL_ORDER : ''}`
  const ls = lines(events, find)
  return ls.length ? `${ask}\n${AWAY_MORE}\n${ls.join('\n')}` : ask
}

/**
 * Whether the user's return earns a brief: away long enough, and something happened meanwhile (any event the
 * manager heard of, sent or not). Nothing happened: no turn.
 */
export function awayDue(o: { since: number; now: number; awayMin: number; on: boolean; happened: readonly number[] }): boolean {
  if (!o.on || o.awayMin <= 0 || o.now - o.since < o.awayMin * 60_000) return false
  return o.happened.some((t) => t >= o.since)
}

// ---- Standing rules and the action log

/** One thing the manager did on its own by a rule: the log shows it with time, what, why and Undo where there is one. */
export interface ManagerAction {
  id: string
  at: string
  /** The standing rule, or what Auto did (shared/manager-auto.mts). */
  rule: RuleId | AutoRule
  /** What it did, in a few words, naming the session. */
  what: string
  why: string
  session: string | null
  /**
   * How it is taken back: unarchive (and resume if it ran), stop and archive a session it started (and remove the
   * worktree made for it when clean), unarchive and put a removed worktree back, or resume a session it stopped.
   */
  undo: 'unarchive' | 'stop-archive' | 'cleanup' | 'resume' | 'model' | 'groups' | null
  /** It ran before it was archived (unarchive resumes it). */
  wasRunning?: boolean
  /** When the user took it back. */
  undone?: string | null
  /** Once-marker: the same rule never acts twice on this (a session, a stuck episode, a ticket). */
  mark: string
  /** Done at the Auto level (counts toward its caps unless refused). */
  auto?: boolean
  /** Auto was asked for something it never does, or its caps held it: logged, nothing done. */
  refused?: boolean
  /** An answer: the question as the session asked it, and what was given. */
  question?: string | null
  answer?: string | null
  /** The worktree a start made or a clean-up removed, for the Undo; `removed` once it is gone. */
  worktree?: { path: string; branch: string; repo: string; removed: boolean } | null
  /** What the Undo did besides (a worktree kept because it had changes). */
  undoNote?: string | null
  /** A grouping applied at the Auto level: the project's groups before it, for the Undo. */
  groupsBefore?: { project: string; groups: import('./projects.mts').TopicGroup[] }[] | null
}
/** What Auto did, by kind (start, nudge, answer, clean-up, holding a session for a limit and resuming it, refusals, the budget fallback). */
export type AutoRule = 'autoStart' | 'autoNudge' | 'autoAnswer' | 'autoCleanup' | 'autoHold' | 'autoResume' | 'autoRefused' | 'autoFallback' | 'autoModel' | 'autoGroup' | 'clarify'
/** Room for several days at Auto's hourly cap, so the Daily still finds yesterday's actions. */
export const ACTIONS_MAX = 1000

type RuleFacts = Pick<Session, 'id' | 'pr' | 'running' | 'status' | 'ask' | 'archived' | 'manager' | 'parent' | 'stuck'>

/** archiveMerged: a lead whose PR is merged, idle (not working, nothing asked), not yet archived by the rule. */
export function archiveDue(s: RuleFacts, marks: ReadonlySet<string>): string | null {
  if (!watched(s) || s.parent || s.pr?.state !== 'merged') return null
  if ((s.running && s.status === 'working') || s.ask) return null
  const mark = `archiveMerged:${s.id}`
  // Auto's clean-up archives too: an Undo of either must not let the other do it again.
  return marks.has(mark) || marks.has(`autoCleanup:${s.id}`) ? null : mark
}

/** nudgeStuck: a running session marked stuck for no output, once per stuck spell, never while a prompt waits. */
export function nudgeDue(s: RuleFacts, marks: ReadonlySet<string>): string | null {
  if (!watched(s) || !s.running || s.ask || s.stuck?.k !== 'quiet') return null
  const mark = `nudgeStuck:${s.id}:${s.stuck.since}`
  return marks.has(mark) || marks.has(`autoNudge:${s.id}:${s.stuck.since}`) ? null : mark
}

/** What LARP types into the manager when its own turns passed today's Auto budget. */
export const fallbackText = (usd: number, budget: number): string =>
  `${MANAGER_PREFIX} ${FALLBACK_HEAD} ($${usd.toFixed(2)} of $${budget.toFixed(2)}). You are back at Suggest until tomorrow: propose, do not use act.`

export const NUDGE_TEXT = `${MANAGER_PREFIX} You have shown no output for a while. If something blocks you, say what in one line. If a command hangs, stop it and try another way.`

/** A board change the app's main process saw (src/main/board/manager-feed.mts). */
export interface BoardChange {
  tracker: string
  key: string
  summary: string
  kind: 'created' | 'moved' | 'assigned'
  column: string
  assignee: string | null
  /** moved: the folder a session for this ticket would start in, when the app knows one (never guessed). */
  dir?: string | null
}

/** What the batch says about a board change. */
export function boardEvent(c: BoardChange, now: number): ManagerEvent {
  const text = c.kind === 'created' ? `new in ${c.column}` : c.kind === 'moved' ? `moved to ${c.column}` : c.assignee ? `assigned to ${c.assignee}` : 'unassigned'
  return { id: `ticket:${c.tracker}:${c.key}`, k: 'ticket', at: now, text, subject: 'ticket', name: `${c.key} ${c.summary}` }
}

/** ticketStart: a move into the user's column, a folder known, no session with the key yet, not started by the rule before. */
export function ticketStartDue(c: BoardChange, column: string, sessions: readonly Pick<Session, 'key' | 'archived'>[], marks: ReadonlySet<string>): string | null {
  if (c.kind !== 'moved' || !column || c.column.trim().toLowerCase() !== column.trim().toLowerCase() || !c.dir) return null
  if (sessions.some((s) => !s.archived && s.key === c.key)) return null
  const mark = `ticketStart:${c.key}`
  return marks.has(mark) || marks.has(`autoStart:${c.key}`) || marks.has(`clarify:${c.key}`) ? null : mark
}

/** Snapshots of a board as the feed keeps them: column and assignee per ticket key. */
export type BoardSeen = Map<string, { column: string; assignee: string | null }>

/**
 * A board's changes since the last snapshot: new tickets, moves between columns, new assignees. The first snapshot
 * of a board (the app's start, a new tracker) brings none. Sub-tasks are left out.
 */
export function boardDiff(
  prev: BoardSeen | undefined,
  snap: { tracker: string; columns: { name: string; statusIds: string[] }[]; issues: { key: string; summary: string; statusId: string; statusName: string; assignee: string | null }[] }
): { seen: BoardSeen; changes: BoardChange[] } {
  const colOf = (i: { statusId: string; statusName: string }): string => snap.columns.find((c) => c.statusIds.includes(i.statusId))?.name ?? i.statusName
  const seen: BoardSeen = new Map(snap.issues.map((i) => [i.key, { column: colOf(i), assignee: i.assignee ?? null }]))
  if (!prev) return { seen, changes: [] }
  const changes: BoardChange[] = []
  for (const i of snap.issues) {
    const now = seen.get(i.key)!
    const was = prev.get(i.key)
    const base = { tracker: snap.tracker, key: i.key, summary: i.summary, column: now.column, assignee: now.assignee }
    if (!was) changes.push({ ...base, kind: 'created' })
    else {
      if (was.column !== now.column) changes.push({ ...base, kind: 'moved' })
      if (was.assignee !== now.assignee) changes.push({ ...base, kind: 'assigned' })
    }
  }
  return { seen, changes }
}

// ---- CI polling (no model): one gh call per open PR of a live session, slower while nothing changes

export const CI_FIRST_MS = 10_000
export const CI_BASE_MS = 60_000
/** While checks run, it asks at least this often; with nothing running, it backs off to the slow end. */
export const CI_PENDING_MAX_MS = 4 * 60_000
export const CI_IDLE_MAX_MS = 16 * 60_000

/** The wait before asking about a PR again. */
export function ciGap(prev: number | null, changed: boolean, pending: boolean): number {
  if (prev == null || changed) return CI_BASE_MS
  return Math.min(prev * 2, pending ? CI_PENDING_MAX_MS : CI_IDLE_MAX_MS)
}

// ---- Inbox: every question and permission prompt waiting for the user (no model)

export interface InboxItem {
  id: string
  name: string
  title: string
  detail: string | null
  from: string | null
  /** Since when it waits (the session's status time). */
  at: string | null
  /** When Claude Code refuses it itself if nobody answers (epoch ms). */
  blocks: number | null
  manager: boolean
}

/** Oldest first: what waits longest comes first. */
export function inboxOf(sessions: Session[]): InboxItem[] {
  return sessions
    .filter((s) => s.running && !s.archived && s.ask)
    .map((s) => ({
      id: s.id,
      name: s.key ?? s.name,
      title: s.ask!.title || 'Waiting for you',
      detail: s.ask!.question ?? s.ask!.detail ?? null,
      from: s.ask!.from ?? null,
      at: s.statusAt ?? null,
      blocks: s.ask!.blocks?.at ?? null,
      manager: !!s.manager
    }))
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
}

// ---- Proposals: what the manager suggests, as cards the user clicks

export type ProposalAction = 'start' | 'message' | 'archive' | 'open' | 'soul' | 'automode' | 'group'
export const PROPOSAL_ACTIONS: ProposalAction[] = ['start', 'message', 'archive', 'open', 'soul', 'automode', 'group']
/** Open cards the manager may have at once. */
export const MANAGER_PROPOSALS_MAX = 8
export const MESSAGE_MAX = 4000

/** The button and the card's head for each action. */
export const ACTION_TEXT: Record<ProposalAction, { head: string; button: string }> = {
  start: { head: 'Proposed session', button: 'Start' },
  message: { head: 'Message', button: 'Send' },
  archive: { head: 'Archive', button: 'Archive' },
  open: { head: 'Look at', button: 'Open' },
  soul: { head: 'Soul edit', button: 'Apply' },
  automode: { head: 'Auto mode', button: 'Switch' },
  group: { head: 'Groups', button: 'Apply' }
}

/** The manager's notes file: at most this many characters. */
export const NOTES_MAX = 20_000
