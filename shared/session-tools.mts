// The session tools: four LARP MCP tools a session uses to change things in LARP about itself (results, a view in
// its side panel, a proposed session, a notification). The daemon keeps their state (daemon/session-tools.mts), the
// MCP server offers them (daemon/mcp-session-tools.mts), the app shows them.
// Pure, no node: imports: the renderer loads it too.

export const SESSION_TOOL_NAMES = ['attach_result', 'open_view', 'propose_session', 'notify'] as const
export type SessionToolName = (typeof SESSION_TOOL_NAMES)[number]
export const isSessionTool = (n: unknown): n is SessionToolName => SESSION_TOOL_NAMES.includes(n as SessionToolName)

/** What the settings call each tool, and what it does in a few words. */
export const SESSION_TOOL_INFO: Record<SessionToolName, { label: string; text: string }> = {
  attach_result: { label: 'Results', text: 'Links, files and short notes the session hands you, in its Results list.' },
  open_view: { label: 'Open views', text: 'A page, file or diff in the session’s own side panel. Never takes focus.' },
  propose_session: { label: 'Session proposals', text: 'A card with a proposed new session. Nothing starts until you click Start.' },
  notify: { label: 'Notifications', text: 'Info shows in LARP. Important also raises a desktop notification.' }
}

export const TITLE_MAX = 80
export const TEXT_MAX = 2000
export const NOTIFY_MAX = 200
export const BRIEF_MAX = 8000
/** Open proposals per session, results kept per session. */
export const PROPOSALS_MAX = 3
export const RESULTS_MAX = 20
/** One notification per this long per session. */
export const NOTIFY_EVERY_MS = 30_000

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
  /** The manager's proposals (shared/manager.mts): what a click does. Missing: start a session with the brief. */
  action?: import('./manager.mts').ProposalAction
  /** message, archive, open: the session it is about. */
  target?: string | null
  /** message: the text typed into the target once the user clicks Send. */
  text?: string | null
  /** start: the board ticket it is for; Start links the session to it (its own worktree, /ticket). */
  key?: string | null
  /** soul: the text of the soul file it replaces (empty: the new text is added at the end), and why. */
  old?: string | null
  why?: string | null
  /** start: a board start the manager held because the ticket leaves these open; New session opens with them. */
  questions?: import('./clarify.mts').Question[]
  /** group: the groups of `project` it makes or fills, each with the lead sessions that go in it (ids). */
  groups?: import('./groups.mts').GroupPlan[] | null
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

/** Short ids for results and proposals. */
export const shortId = (prefix: string): string => `${prefix}${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 6)}`
