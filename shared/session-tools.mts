// The session tools: six LARP MCP tools a session uses to change things in LARP about itself (a progress line, a
// wake-up message, results, a view in its side panel, a proposed session, a notification). The daemon keeps their
// state (daemon/session-tools.mts), the MCP server offers them (daemon/mcp-session-tools.mts), the app shows them.
// Pure, no node: imports: the renderer loads it too.

export const SESSION_TOOL_NAMES = ['set_progress', 'wake_me', 'attach_result', 'open_view', 'propose_session', 'notify'] as const
export type SessionToolName = (typeof SESSION_TOOL_NAMES)[number]
export const isSessionTool = (n: unknown): n is SessionToolName => SESSION_TOOL_NAMES.includes(n as SessionToolName)

/** What the settings call each tool, and what it does in a few words. */
export const SESSION_TOOL_INFO: Record<SessionToolName, { label: string; text: string }> = {
  set_progress: { label: 'Progress line', text: 'A short line such as "tests 3/5" on the session’s row, tab and chat header, until its turn ends.' },
  wake_me: { label: 'Wake me', text: 'A message to the session later: at a time, or when CI, a PR or another session is done. LARP polls, the model does not.' },
  attach_result: { label: 'Results', text: 'Links, files and short notes the session hands you, in its Results list.' },
  open_view: { label: 'Open views', text: 'A page, file or diff in the session’s own side panel. Never takes focus.' },
  propose_session: { label: 'Session proposals', text: 'A card with a proposed new session. Nothing starts until you click Start.' },
  notify: { label: 'Notifications', text: 'Info shows in LARP. Important also raises a desktop notification.' }
}

export const PROGRESS_MAX = 60
export const TITLE_MAX = 80
export const TEXT_MAX = 2000
export const NOTIFY_MAX = 200
export const BRIEF_MAX = 8000
/** Pending wakes per session, open proposals per session, results kept per session. */
export const WAKES_MAX = 5
export const PROPOSALS_MAX = 3
export const RESULTS_MAX = 20
/** One progress update per this long per session; later ones in the window wait and the newest is shown. */
export const PROGRESS_EVERY_MS = 5000
/** One notification per this long per session. */
export const NOTIFY_EVERY_MS = 30_000
/** The furthest a wake can lie ahead, and how long a condition is watched when no `after`/`at` says. */
export const WAKE_MAX_MS = 7 * 24 * 3600_000
export const WAKE_WATCH_MS = 24 * 3600_000

export interface Progress {
  text: string
  /** 0..1, when the session knows it. */
  fraction: number | null
  at: string
}

export type WakeCondition =
  | { kind: 'ci'; repo: string; run: number | null; pr: number | null }
  | { kind: 'pr'; repo: string; pr: number }
  | { kind: 'session'; session: string; name: string }

export interface Wake {
  id: string
  session: string
  why: string
  createdAt: string
  /** A time wake: when. A condition wake: when LARP gives up watching (it wakes the session then too). */
  due: string
  when: WakeCondition | null
  /** pending: not met yet. ready: met, the message waits for the session's next free turn. */
  state: 'pending' | 'ready'
  /** The message, once ready. */
  text?: string
  /** When the condition was last looked at (gh), for the poll. */
  checkedAt?: string | null
}

/** What the app shows of a wake (Session.wakes). */
export interface WakeView {
  id: string
  why: string
  due: string
  /** "CI for pxldi/larp#67", "ACME-12 ends its turn"; null for a time wake. */
  watch: string | null
  state: Wake['state']
}

export type ResultKind = 'url' | 'file' | 'text'
export interface Result {
  id: string
  kind: ResultKind
  title: string
  at: string
  url?: string
  path?: string
  text?: string
  /** A file's size when it was attached. */
  size?: number
  /** For files the app can show: image or video, by extension. */
  media?: 'image' | 'video' | null
}

export interface Proposal {
  id: string
  title: string
  brief: string
  dir: string
  project: string | null
  at: string
}

/** A view opened next to the session: what the app's side panel does with it. */
export type OpenView =
  | { kind: 'url'; url: string }
  | { kind: 'file'; path: string; line: number | null }
  | { kind: 'changes'; range: string | null }
  | { kind: 'reload' }

/** What a tool sends to the apps that is not kept on the session. */
export type SessionToolEvent =
  | { tool: 'open_view'; view: OpenView; id: string }
  | { tool: 'notify'; level: 'info' | 'important'; text: string; id: string }

// ---- Argument checks (the MCP server and the daemon both run them; the daemon's word counts)

type Args = Record<string, unknown>

const str = (a: Args, k: string): string => (typeof a[k] === 'string' ? (a[k] as string).trim() : '')

/** One line: runs of whitespace become one space. */
export const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim()

/** Cut to `max` characters with an ellipsis. */
export const cut = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max - 1)}…` : t)

export function progressArgs(a: Args, now = new Date()): Progress | null {
  const text = cut(oneLine(str(a, 'text')), PROGRESS_MAX)
  if (!text) return null
  const f = a.fraction
  const fraction = typeof f === 'number' && Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : null
  return { text, fraction, at: now.toISOString() }
}

/** "90s", "15m", "2h", "1d", "1h30m", or a number of minutes. Null: not a duration. */
export function parseDuration(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v * 60_000 : null
  if (typeof v !== 'string') return null
  const t = v.trim().toLowerCase().replace(/\s+/g, '')
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) * 60_000
  const unit: Record<string, number> = { s: 1000, m: 60_000, h: 3600_000, d: 86_400_000 }
  const re = /(\d+(?:\.\d+)?)(s|m|h|d)/g
  let ms = 0
  let used = 0
  for (const m of t.matchAll(re)) {
    ms += Number(m[1]) * unit[m[2]]
    used += m[0].length
  }
  return used === t.length && ms > 0 ? ms : null
}

/** An ISO time, or "HH:MM" today (tomorrow when it has passed), in local time. */
export function parseAt(v: unknown, now: Date): number | null {
  if (typeof v !== 'string' || !v.trim()) return null
  const t = v.trim()
  const hm = t.match(/^(\d{1,2}):(\d{2})$/)
  if (hm) {
    const d = new Date(now)
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0)
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
    return Number(hm[1]) < 24 && Number(hm[2]) < 60 ? d.getTime() : null
  }
  const ms = Date.parse(t)
  return Number.isFinite(ms) ? ms : null
}

/** owner/name as gh -R takes it; nothing that could pass as a flag. */
export function checkRepo(r: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(r) || r.startsWith('-') || r.includes('..')) throw new Error(`repo "${r.slice(0, 60)}" is not owner/name`)
  return r
}

function whole(a: Args, k: string): number | null {
  const v = a[k]
  if (v == null || v === '') return null
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw new Error(`${k} must be a whole number`)
  return n
}

/** "owner/name#12" or a PR URL in `pr`: some models pass the whole reference there. */
function prRef(a: Args): { repo: string | null; pr: number | null } {
  const v = typeof a.pr === 'string' ? a.pr.trim() : null
  const m = v?.match(/^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:#|\/pull\/)(\d+)\/?$/)
  if (m) return { repo: m[1], pr: Number(m[2]) }
  return { repo: null, pr: whole(a, 'pr') }
}

/**
 * A new wake from wake_me's arguments. `findSession` resolves a session reference to its id and name. Throws a
 * sentence the model can act on.
 */
export function wakeArgs(
  a: Args,
  session: string,
  now: Date,
  findSession: (ref: string) => { id: string; name: string } | null,
  id: string
): Wake {
  const why = cut(oneLine(str(a, 'why')), 200)
  if (!why) throw new Error('why missing: say in a few words what to do when woken')
  const after = a.after == null || a.after === '' ? null : parseDuration(a.after)
  if (a.after != null && a.after !== '' && after == null) throw new Error('after: a duration such as 90s, 15m, 2h or 1d')
  const at = a.at == null || a.at === '' ? null : parseAt(a.at, now)
  if (a.at != null && a.at !== '' && at == null) throw new Error('at: an ISO time or HH:MM')
  if (after != null && at != null) throw new Error('give at or after, not both')
  const kind = str(a, 'when')
  let when: WakeCondition | null = null
  if (kind === 'ci' || kind === 'pr') {
    const ref = prRef(a)
    const repo = checkRepo(str(a, 'repo') || ref.repo || '')
    if (kind === 'pr') {
      if (!ref.pr) throw new Error('when pr: give pr (its number)')
      when = { kind, repo, pr: ref.pr }
    } else {
      const run = whole(a, 'run')
      if (!run && !ref.pr) throw new Error('when ci: give run (a GitHub Actions run id) or pr (its checks)')
      when = { kind, repo, run, pr: run ? null : ref.pr }
    }
  } else if (kind === 'session') {
    const ref = str(a, 'session')
    if (!ref) throw new Error('when session: give session (an id or ticket key)')
    const s = findSession(ref)
    if (!s) throw new Error(`no LARP session ${ref}`)
    if (s.id === session) throw new Error('when session: another session, not this one')
    when = { kind, session: s.id, name: s.name }
  } else if (kind) throw new Error('when: ci, pr or session')
  if (!when && after == null && at == null) throw new Error('give at, after or when')
  const dueMs = at ?? (after != null ? now.getTime() + after : now.getTime() + WAKE_WATCH_MS)
  if (dueMs <= now.getTime()) throw new Error('at lies in the past')
  if (dueMs - now.getTime() > WAKE_MAX_MS) throw new Error('at most 7 days ahead')
  return { id, session, why, createdAt: now.toISOString(), due: new Date(dueMs).toISOString(), when, state: 'pending', checkedAt: null }
}

/** What a wake watches, in a few words. */
export function watchText(w: WakeCondition | null): string | null {
  if (!w) return null
  if (w.kind === 'ci') return w.run ? `CI run ${w.run} in ${w.repo}` : `CI for ${w.repo}#${w.pr}`
  if (w.kind === 'pr') return `${w.repo}#${w.pr} merged or closed`
  return `${w.name} ends its turn`
}

export const wakeView = (w: Wake): WakeView => ({ id: w.id, why: w.why, due: w.due, watch: watchText(w.when), state: w.state })

/**
 * The message typed into the session when it wakes. Only fixed words and what LARP checked itself, plus the
 * session's own `why`: nothing another session or a remote wrote.
 */
export function wakeMessage(w: Wake, what: string): string {
  return `[larp] wake_me: ${what}. You asked to be woken to: ${w.why}`
}

/** A GitHub Actions run, as `gh run view --json status,conclusion` gives it: null while it runs. */
export function runOutcome(j: { status?: string; conclusion?: string }): string | null {
  if (j.status !== 'completed') return null
  return j.conclusion || 'done'
}

/**
 * A PR's checks as `gh pr checks --json bucket,name` gives them: null while any is pending or none reported yet.
 * Buckets: pass, fail, pending, skipping, cancel.
 */
export function checksOutcome(list: { bucket?: string; name?: string }[]): string | null {
  if (!list.length || list.some((c) => c.bucket === 'pending')) return null
  const failed = list.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel')
  if (!failed.length) return 'success'
  const names = failed.map((c) => oneLine(c.name ?? '')).filter((n) => /^[\w .:/()-]{1,60}$/.test(n))
  return `failure (${failed.length} failed${names.length ? `: ${names.slice(0, 3).join(', ')}` : ''})`
}

/** A PR's state as `gh pr view --json state` gives it: null while open. */
export function prOutcome(j: { state?: string }): string | null {
  if (j.state === 'MERGED') return 'merged'
  if (j.state === 'CLOSED') return 'closed'
  return null
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i
const VIDEO = /\.(mp4|webm|mov|m4v|ogv)$/i
export const mediaOf = (path: string): Result['media'] => (IMAGE.test(path) ? 'image' : VIDEO.test(path) ? 'video' : null)

/** attach_result's arguments, before the daemon looks at a file. Exactly one of url, path, text. */
export function resultArgs(a: Args, id: string, now = new Date()): Result {
  const given = (['url', 'path', 'text'] as const).filter((k) => str(a, k))
  if (given.length !== 1) throw new Error('give exactly one of url, path or text')
  const raw = str(a, given[0])
  const kind: ResultKind = given[0] === 'path' ? 'file' : given[0]
  const title = cut(oneLine(str(a, 'title')), TITLE_MAX)
  const base = { id, kind, at: now.toISOString() }
  if (kind === 'url') {
    let u: URL
    try {
      u = new URL(raw)
    } catch {
      throw new Error('url is not an address')
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('url: http or https only')
    return { ...base, url: u.href, title: title || u.host + (u.pathname === '/' ? '' : u.pathname) }
  }
  if (kind === 'text') {
    if (raw.length > TEXT_MAX) throw new Error(`text: at most ${TEXT_MAX} characters; attach a file for more`)
    return { ...base, text: raw, title: title || cut(oneLine(raw), 40) }
  }
  return { ...base, path: raw, title: title || raw.split('/').pop() || raw, media: mediaOf(raw) }
}

export function proposalArgs(a: Args, dir: string, id: string, now = new Date()): Proposal {
  const title = cut(oneLine(str(a, 'title')), TITLE_MAX)
  const brief = str(a, 'brief')
  if (!title) throw new Error('title missing')
  if (!brief) throw new Error('brief missing: the new session’s first prompt, complete and self-contained')
  if (brief.length > BRIEF_MAX) throw new Error(`brief: at most ${BRIEF_MAX} characters`)
  return { id, title, brief, dir, project: str(a, 'project') || null, at: now.toISOString() }
}

export function notifyArgs(a: Args): { level: 'info' | 'important'; text: string } {
  const text = cut(oneLine(str(a, 'text')), NOTIFY_MAX)
  if (!text) throw new Error('text missing')
  const level = str(a, 'level') || 'info'
  if (level !== 'info' && level !== 'important') throw new Error('level: info or important')
  return { level, text }
}

/**
 * One update per `every` ms per key: the first goes at once, later ones in the window wait and the newest of them
 * goes when the window ends. `clock` and `timer` are for tests.
 */
export class Coalescer<T> {
  private last = new Map<string, number>()
  private waiting = new Map<string, { value: T; timer: unknown }>()
  private readonly every: number
  private readonly apply: (key: string, value: T) => void
  private readonly clock: () => number
  private readonly timer: (f: () => void, ms: number) => unknown
  private readonly clear: (t: unknown) => void
  constructor(
    every: number,
    apply: (key: string, value: T) => void,
    clock: () => number = Date.now,
    timer: (f: () => void, ms: number) => unknown = (f, ms) => {
      const t = setTimeout(f, ms)
      ;(t as { unref?: () => void }).unref?.()
      return t
    },
    clear: (t: unknown) => void = (t) => clearTimeout(t as ReturnType<typeof setTimeout>)
  ) {
    this.every = every
    this.apply = apply
    this.clock = clock
    this.timer = timer
    this.clear = clear
  }

  /** Returns whether it went out now (false: it waits for the end of the window). */
  push(key: string, value: T): boolean {
    const now = this.clock()
    const since = now - (this.last.get(key) ?? -Infinity)
    const w = this.waiting.get(key)
    if (since >= this.every && !w) {
      this.last.set(key, now)
      this.apply(key, value)
      return true
    }
    if (w) {
      w.value = value
      return false
    }
    const timer = this.timer(() => {
      const x = this.waiting.get(key)
      this.waiting.delete(key)
      if (!x) return
      this.last.set(key, this.clock())
      this.apply(key, x.value)
    }, this.every - since)
    this.waiting.set(key, { value, timer })
    return false
  }

  /** Drop what waits for `key` (its turn ended: the progress goes). */
  drop(key: string): void {
    const w = this.waiting.get(key)
    if (w) this.clear(w.timer)
    this.waiting.delete(key)
  }
}

/** Whether `key` may act now, at most once per `every` ms; returns the ms to wait when not. */
export class Limiter {
  private last = new Map<string, number>()
  private readonly every: number
  private readonly clock: () => number
  constructor(every: number, clock: () => number = Date.now) {
    this.every = every
    this.clock = clock
  }
  take(key: string): number {
    const now = this.clock()
    const wait = (this.last.get(key) ?? -Infinity) + this.every - now
    if (wait > 0) return wait
    this.last.set(key, now)
    return 0
  }
}

/** Short ids for wakes, results and proposals. */
export const shortId = (prefix: string): string => `${prefix}${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 6)}`
