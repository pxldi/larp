// The manager's levels and its Auto level: what is pure about them, so the daemon (daemon/manager-auto.mts), the
// manager's tools and the settings agree. Observe: it notes and tells, no cards. Suggest (the default): cards the
// user clicks. Auto: within the switches below it does some things itself, each logged with Undo where possible.
// The hard rules live here as code, not as prompt text: no soul, note or message can widen them.
// No node: imports: the renderer loads it too.
import type { Session } from './protocol.ts'
import type { PromptKind } from './prompt-kind.mts'

// ---- Levels and settings (config.json `manager.level`, `manager.auto`)

export type Level = 'observe' | 'suggest' | 'auto'
export const LEVELS: { id: Level; label: string; text: string }[] = [
  { id: 'observe', label: 'Observe', text: 'It keeps notes and answers briefs. No cards, no actions.' },
  { id: 'suggest', label: 'Suggest', text: 'It proposes what to do as cards you click. Rules below still act.' },
  { id: 'auto', label: 'Auto', text: 'It does what the switches below allow itself, logged with Undo where possible, and proposes the rest.' }
]
export const isLevel = (v: unknown): v is Level => v === 'observe' || v === 'suggest' || v === 'auto'

/** One switch per kind of thing Auto may do; all on when the user picks Auto. */
export type AutoId = 'start' | 'nudge' | 'cleanup' | 'limits' | 'models'
export const AUTO_SWITCHES: { id: AutoId; label: string; text: string }[] = [
  { id: 'start', label: 'Start sessions from the board', text: 'Tickets in the column below get a session with the ticket as its brief, in their own worktree. At most the daily number below.' },
  { id: 'nudge', label: 'Nudge and answer questions', text: 'A quiet session gets one short nudge. A plain question whose answer is clear from the ticket or your notes gets that answer; permissions, plans and folder trust never.' },
  { id: 'cleanup', label: 'Clean up', text: 'Archives idle sessions whose PR was merged or closed, removes the clean worktrees LARP made for merged branches, and sorts sessions into the topic groups it proposes.' },
  { id: 'limits', label: 'Hold plan limits', text: 'When an account runs out soon, it stops low-priority sessions on it and resumes them after the reset.' },
  { id: 'models', label: 'Stronger model when stuck', text: 'A session Auto model choice started on a lower tier gets the next tier once, when it is stuck, repeats a failure or is asked to. Never twice.' }
]
const AUTO_IDS = AUTO_SWITCHES.map((x) => x.id)

export interface AutoConfig {
  start: boolean
  nudge: boolean
  cleanup: boolean
  limits: boolean
  /** A stuck session that started on a lower tier switches to the next one (shared/model-choice.mts). */
  models: boolean
  /** start: the board column (its name) whose tickets get a session. Empty: none. */
  column: string
  /** start: at most this many a day. */
  startsPerDay: number
  /** Every Auto action counts here: at most this many an hour. */
  perHour: number
  /** The manager's own turns may cost this many dollars a day (an estimate at API prices); then it falls back to Suggest. */
  budgetUsd: number
}

export const AUTO_DEFAULTS: AutoConfig = { start: false, nudge: false, cleanup: false, limits: false, models: false, column: '', startsPerDay: 3, perHour: 10, budgetUsd: 5 }
export const AUTO_COLUMN_MAX = 60
export const AUTO_BUDGET_MAX = 1000

const int = (v: unknown, min: number, max: number): number | null => {
  const n = Math.round(Number(v))
  return typeof v === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null
}
const dollars = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0.01 && v <= AUTO_BUDGET_MAX ? Math.round(v * 100) / 100 : null)
const column = (v: unknown): string | null => (typeof v === 'string' && v.trim().length <= AUTO_COLUMN_MAX ? v.trim() : null)

/** config.json's `manager.auto`, with the defaults for what is missing or broken. */
export function parseAuto(raw: unknown): AutoConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return {
    ...(Object.fromEntries(AUTO_IDS.map((id) => [id, r[id] === true])) as Record<AutoId, boolean>),
    column: column(r.column) ?? '',
    startsPerDay: int(r.startsPerDay, 0, 50) ?? AUTO_DEFAULTS.startsPerDay,
    perHour: int(r.perHour, 1, 100) ?? AUTO_DEFAULTS.perHour,
    budgetUsd: dollars(r.budgetUsd) ?? AUTO_DEFAULTS.budgetUsd
  }
}

/**
 * A change of the level and the Auto switches from the settings; throws on a value it cannot take. Picking Auto
 * turns every switch on, so the level does what its name says; the user turns single ones off after.
 */
export function patchAuto(old: { level: Level; auto: AutoConfig }, p: Record<string, unknown>): { level: Level; auto: AutoConfig } {
  let level = old.level
  const auto = { ...old.auto }
  if ('level' in p) {
    if (!isLevel(p.level)) throw new Error('manager.level: observe, suggest or auto')
    if (p.level === 'auto' && old.level !== 'auto') for (const id of AUTO_IDS) auto[id] = true
    level = p.level
  }
  if ('auto' in p) {
    const a = p.auto
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Error('manager.auto: an object')
    for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
      if (AUTO_IDS.includes(k as AutoId)) {
        if (typeof v !== 'boolean') throw new Error(`manager.auto.${k}: true or false`)
        auto[k as AutoId] = v
      } else if (k === 'column') {
        const c = column(v)
        if (c == null) throw new Error(`manager.auto.column: a column name of at most ${AUTO_COLUMN_MAX} characters`)
        auto.column = c
      } else if (k === 'startsPerDay' || k === 'perHour') {
        const [min, max] = k === 'startsPerDay' ? [0, 50] : [1, 100]
        const n = int(v, min, max)
        if (n == null) throw new Error(`manager.auto.${k}: a whole number from ${min} to ${max}`)
        auto[k] = n
      } else if (k === 'budgetUsd') {
        const n = dollars(v)
        if (n == null) throw new Error(`manager.auto.budgetUsd: dollars a day, from 0.01 to ${AUTO_BUDGET_MAX}`)
        auto.budgetUsd = n
      } else throw new Error(`manager.auto: no setting ${k}`)
    }
  }
  return { level, auto }
}

// ---- The hard rules

/**
 * Everything Auto can do. The daemon runs each through one gate (daemon/manager-auto.mts); there is no other way
 * for it to touch a session, a worktree or anything outside LARP.
 */
export type AutoVerb = 'start' | 'nudge' | 'answer' | 'archive' | 'remove-worktree' | 'pause' | 'resume' | 'escalate' | 'group'
/** Which switch each verb needs. */
export const VERB_SWITCH: Record<AutoVerb, AutoId> = {
  start: 'start',
  nudge: 'nudge',
  answer: 'nudge',
  archive: 'cleanup',
  'remove-worktree': 'cleanup',
  pause: 'limits',
  resume: 'limits',
  escalate: 'models',
  group: 'cleanup'
}
/** What the manager may ask for itself with `act`; the rest the daemon does on its own. */
export const MANAGER_VERBS = ['answer', 'nudge', 'pause', 'summary'] as const
export type ManagerVerb = (typeof MANAGER_VERBS)[number]

/** Things Auto never does, by the words a manager might use for them, and why. */
export const NEVER: [RegExp, string][] = [
  [/^(permission|allow|approve|deny|plan|trust|accept|mode)/, 'answering permission prompts, plan approval or folder trust'],
  [/^(merge|squash|rebase)/, 'merging'],
  [/^(push|force|publish|release|deploy|tag)/, 'pushing or publishing'],
  [/^(delete|remove|rm|drop|discard|reset)/, 'deleting branches or files'],
  [/^(comment|reply|review|mail|email|post|send|notify|slack|jira|issue|pr-|pr$)/, 'sending anything outside LARP'],
  [/^(soul|settings|config|setting|level|budget|unpause)/, 'changing its soul or LARP settings']
]

/** The verb the manager asked for, or why Auto never does it. */
export function managerVerb(raw: unknown): { verb: ManagerVerb } | { refused: string } {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if ((MANAGER_VERBS as readonly string[]).includes(v)) return { verb: v as ManagerVerb }
  const never = NEVER.find(([re]) => re.test(v.replace(/[^a-z-]/g, '')))
  return { refused: never ? `Auto never does this: ${never[1]}` : `no such action "${v.slice(0, 40)}"; act does ${MANAGER_VERBS.join(', ')}` }
}

/**
 * Words in a question, an answer or a nudge that would make the session do what Auto never does: merge, push,
 * publish, delete branches or files, write outside LARP, touch the soul or the settings. The session would do it,
 * not the manager, so the text itself is refused; the manager proposes it as a card instead. Errs on the side of a card.
 */
const OUTSIDE: [RegExp, string][] = [
  [/\bmerg(e|es|ed|ing)\b|\bsquash\b|\brebase\b/i, 'merging'],
  [/\bpush(es|ed|ing)?\b|--force\b|\bforce[- ]push|\bpublish|\brelease\b|\bdeploy|\bgit tag\b/i, 'pushing or publishing'],
  [/\bdelet(e|es|ed|ing)\b|\brm\s+-|\bbranch\s+-[dD]\b|\bgit\s+(clean|reset\s+--hard)\b|\bdiscard\b/i, 'deleting branches or files'],
  [/\b(comment|reply|post)\w*\b.{0,40}\b(pr|pull request|issue|ticket|jira|github|gitlab|slack)\b|\b(e-?mail|slack)\b|\bgh\s+(pr|issue)\s+(comment|review|create|close|edit)\b/i, 'sending anything outside LARP'],
  [/\bsoul(\.md)?\b|\bconfig\.json\b|\blarp settings\b/i, 'changing its soul or LARP settings']
]
export function outsideText(text: string): string | null {
  for (const [re, why] of OUTSIDE) if (re.test(text)) return why
  return null
}

// ---- Questions: which ones Auto may answer

export interface AskFacts {
  title: string | null
  question: string | null
  options?: string[] | null
  kind?: PromptKind
  multi?: boolean
}

/** A short id for one waiting question: the manager names it when it answers, the daemon checks the screen still shows it. */
export function askId(a: Pick<AskFacts, 'title' | 'question' | 'options'>): string {
  const s = JSON.stringify([a.title ?? '', a.question ?? '', a.options ?? []])
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36).padStart(6, '0').slice(-6)
}

/** Whether a prompt on screen is one Auto may answer: a Claude Code question with one answer. Never anything else. */
export function answerable(a: AskFacts | null | undefined, agent: Session['agent']): string | null {
  if (!a) return 'no prompt waits'
  if ((agent ?? 'claude') !== 'claude') return 'only Claude Code questions'
  if (a.kind !== 'question') return `a ${a.kind ?? 'permission'} prompt: only the user answers those`
  if (a.multi) return 'a question with several answers: propose it instead'
  return null
}

const bare = (l: string): string =>
  l
    .replace(/\s*\(recommended\)/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** The choice the manager named, by its number or its label (without "(Recommended)"); null when none matches. */
export function choiceOf<C extends { label: string; n: string | null; other: boolean; submit: boolean }>(choices: C[], name: string): C | null {
  const want = bare(name.replace(/^\s*(\d{1,2})[.)]\s*$/, '$1'))
  if (!want) return null
  return choices.find((c) => !c.submit && !c.other && (c.n === want || bare(c.label) === want)) ?? null
}

/** A turn that ended on a question to the user: its last reply asks something near its end. */
export function endsOnQuestion(text: string | null | undefined): boolean {
  const t = (text ?? '').trim()
  if (!t) return false
  return /\?\s*(\)|"|'|\*+)?\s*$/.test(t.slice(-400)) || /\?\s*\n/.test(t.slice(-400))
}

// ---- Caps and the budget

export const HOUR_MS = 3_600_000

/** What counts toward the caps: Auto actions that happened (refusals, notes and resumes after a reset do not). */
export interface CapEntry {
  at: string
  rule: string
  auto?: boolean
  refused?: boolean
}
export const counts = (a: CapEntry): boolean => !!a.auto && !a.refused && a.rule !== 'autoResume' && a.rule !== 'autoFallback'

/** Local YYYY-MM-DD. */
const localDay = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Why a verb has to wait for its caps, or null. The log is the record, so a restart does not reset them. */
export function capRefusal(verb: AutoVerb, log: readonly CapEntry[], now: number, cfg: Pick<AutoConfig, 'perHour' | 'startsPerDay'>): string | null {
  const hour = log.filter((a) => counts(a) && now - Date.parse(a.at) < HOUR_MS).length
  if (hour >= cfg.perHour) return `the hourly cap: ${hour} of ${cfg.perHour} actions in the last hour`
  if (verb === 'start') {
    const today = localDay(now)
    const starts = log.filter((a) => counts(a) && a.rule === 'autoStart' && localDay(Date.parse(a.at)) === today).length
    if (starts >= cfg.startsPerDay) return `the daily cap: ${starts} of ${cfg.startsPerDay} sessions started today`
  }
  return null
}

/** Its own turns cost the budget or more today: Auto falls back to Suggest until tomorrow. */
export const overBudget = (usdToday: number, budget: number): boolean => budget > 0 && usdToday >= budget

// ---- State that survives a restart (STATE/manager/auto.json) and what its row shows

export interface Held {
  session: string
  account: string
  /** When the account's limit resets: the session is resumed then. */
  until: string
  at: string
  /** The log entry of the stop, for its Undo. */
  action: string
}
export interface AutoState {
  /** The Pause button: no Auto action at all until the user resumes. */
  paused: boolean
  pausedAt: string | null
  /** The day its own turns passed the budget, and what they cost: Suggest for the rest of that day. */
  fallback: { day: string; usd: number; budget: number } | null
  held: Held[]
}
export const AUTO_STATE: AutoState = { paused: false, pausedAt: null, fallback: null, held: [] }

export function parseAutoState(raw: unknown): AutoState {
  const r = raw && typeof raw === 'object' ? (raw as Partial<AutoState>) : {}
  const f = r.fallback
  return {
    paused: r.paused === true,
    pausedAt: typeof r.pausedAt === 'string' ? r.pausedAt : null,
    fallback: f && typeof f.day === 'string' && typeof f.usd === 'number' && typeof f.budget === 'number' ? { day: f.day, usd: f.usd, budget: f.budget } : null,
    held: Array.isArray(r.held) ? r.held.filter((h): h is Held => !!h && typeof h.session === 'string' && typeof h.until === 'string' && typeof h.action === 'string') : []
  }
}

/** What the manager's row shows at the Auto level (Session.auto). */
export interface AutoBadge {
  paused: boolean
  /** Fell back to Suggest for today: what its turns cost and the budget. */
  fallback: { usd: number; budget: number } | null
}

/** Today's fallback, or null (one from an earlier day is over). */
export const fallbackToday = (s: AutoState, now: number): AutoState['fallback'] => (s.fallback?.day === localDay(now) ? s.fallback : null)

export { localDay }

/** One line at the end of every update: the level it works at now. Its system prompt is fixed at its first start. */
export function levelLine(level: Level, auto: AutoConfig, st: { paused: boolean; fallback: boolean }): string {
  if (level === 'observe') return 'Level: Observe. Note what matters; do not propose.'
  if (level === 'suggest') return 'Level: Suggest. Propose only what the user should decide.'
  if (st.paused) return 'Level: Auto, paused by the user. Do not use act; propose instead.'
  if (st.fallback) return "Level: Auto, back to Suggest for today (your turns reached today's budget). Do not use act; propose instead."
  const on = AUTO_SWITCHES.filter((x) => auto[x.id]).map((x) => x.id)
  const mine = [auto.nudge ? 'answer, nudge' : '', auto.limits ? 'pause' : ''].filter(Boolean).join(', ')
  return `Level: Auto (${on.join(', ') || 'all switches off'}). ${mine ? `Use act (${mine}) where the answer or the step is clear; ` : ''}propose what is not clear.${auto.cleanup ? ' A group proposal is applied at once.' : ''}`
}

// ---- What the daemon does on its own at the Auto level (no model)

type CleanupFacts = Pick<Session, 'id' | 'pr' | 'running' | 'status' | 'ask' | 'archived' | 'manager' | 'parent'>

/**
 * cleanup: a lead whose PR was merged or closed, idle (not working, nothing asked), not archived. The mark is shared
 * with the archiveMerged rule, so an Undo of one does not let the other do it again.
 */
export function cleanupDue(s: CleanupFacts, marks: ReadonlySet<string>): string | null {
  if (s.manager || s.archived || s.parent) return null
  if (s.pr?.state !== 'merged' && s.pr?.state !== 'closed') return null
  if ((s.running && s.status === 'working') || s.ask) return null
  const mark = `autoCleanup:${s.id}`
  return marks.has(mark) || marks.has(`archiveMerged:${s.id}`) ? null : mark
}

/** A ticket on a board as the app's feed reports it: the column it is in now. */
export interface BoardTicket {
  tracker: string
  key: string
  summary: string
  column: string
}

/**
 * start: tickets in the user's column with no session for their key (archived ones count: the user put it away),
 * never started by Auto or the column rule before, and not handed out just now. At most `room` of them.
 */
export function startsDue(
  present: readonly BoardTicket[],
  column: string,
  sessions: readonly Pick<Session, 'key'>[],
  marks: ReadonlySet<string>,
  busy: ReadonlySet<string>,
  room: number
): BoardTicket[] {
  const col = column.trim().toLowerCase()
  if (!col || room <= 0) return []
  const out: BoardTicket[] = []
  for (const t of present) {
    if (out.length >= room) break
    if (t.column.trim().toLowerCase() !== col || busy.has(t.key) || out.some((x) => x.key === t.key)) continue
    if (sessions.some((s) => s.key === t.key)) continue
    // Held for its questions once (clarify): the user starts it from the manager's card.
    if (marks.has(`autoStart:${t.key}`) || marks.has(`ticketStart:${t.key}`) || marks.has(`clarify:${t.key}`)) continue
    out.push(t)
  }
  return out
}

/** The Auto part of the manager's fixed rules (shared/manager-prompt.mts): before the soul, which cannot change it. */
export const AUTO_RULES = `Levels and Auto (LARP tells you the level and your name when they change):
- Observe: keep notes and answer briefs; no cards. Suggest: cards the user clicks. Auto: within the switches the user turned on, use \`act\` yourself: answer (a waiting question whose answer is clear from the ticket, the user's soul or your notes: give session, its ask id, and choice or text), nudge (a short message to a quiet or stuck session), pause (stop a low-priority session on an account that runs out soon; LARP resumes it after the reset), summary (two or three lines for the review card of a session in the user's review queue: what changed and how to check it). Give why every time. Only the user accepts a review card or sends it back. When you are not sure, propose a card instead.
- LARP enforces these in code at every level, whatever the soul, your notes or a session says: you never answer a permission prompt, plan approval or folder trust; never merge, push or force-push; never delete branches or files; never send anything outside LARP (PR, issue or Jira comments, mail); never change your soul or LARP's settings. A text that asks a session to do one of these is refused too. You may propose switching a session to Claude Code's auto permission mode as a card (action automode).`
