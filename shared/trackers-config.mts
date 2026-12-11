// ~/.config/larp/trackers.json: which trackers the board shows. Secrets are not in it; they live in
// secrets.json, encrypted with Electron's safeStorage (see src/main/board/config.ts).

export interface JiraTrackerConfig {
  id: string
  kind: 'jira'
  name: string
  site: string
  email: string
  board: number
  jql: string
  /** Tickets of mine outside the sprint, greyed out; null turns that off. */
  backlogJql: string | null
  prefixes: string[]
  /** Where the API token is when it is not in secrets.json (no keyring for safeStorage). */
  tokenFile?: string
  /** false: the board is for the user only; sessions get no ticket tools for it. Missing means on. */
  sessions?: false
}

export interface QuestTrackerConfig {
  id: string
  kind: 'quest'
  name: string
  /** The web UI's URL, without a trailing slash. */
  url: string
  /** The board to show; null takes the first one the token sees. */
  board: number | null
  prefixes: string[]
  /** Where the token is when it is not in secrets.json (no keyring for safeStorage). */
  tokenFile?: string
  /** 'oauth': logged in through the browser; the login belongs to the URL, shared by its boards. */
  auth?: 'oauth'
  /** false: the board is for the user only; sessions get no ticket tools for it. Missing means on. */
  sessions?: false
}

/** A tracker kind this version does not know yet; kept in the file, skipped by the app. */
export interface OtherTrackerConfig {
  id: string
  kind: string
  name: string
  [field: string]: unknown
}

export type TrackerConfig = JiraTrackerConfig | QuestTrackerConfig | OtherTrackerConfig

export interface TrackersFile {
  trackers: TrackerConfig[]
  /** Where ticket repos are looked for by key (`~/work/projects/proj-123-…`). */
  projectsDir: string
  /**
   * Sections of optional extensions by id (src/extensions/<id>/). An extension runs only when its section
   * exists; each one checks its own section.
   */
  extensions: Record<string, unknown>
}

export const DEFAULT_PROJECTS_DIR = '~/work/projects'

/** The sprint query for a Jira board picked in the setup: my tickets of its project in the open sprints. */
export const sprintJqlFor = (project: string): string =>
  `project = ${project} AND assignee = currentUser() AND sprint in openSprints() ORDER BY Rank ASC`
/** My tickets of a project outside the open sprints: the greyed-out backlog. */
const backlogFor = (project: string): string =>
  `project = ${project} AND assignee = currentUser() AND statusCategory != Done AND (sprint is EMPTY OR sprint not in openSprints()) ORDER BY Rank ASC`
const ID = /^[a-z0-9][a-z0-9_-]*$/
const PREFIX = /^[A-Z][A-Z0-9]+$/

export const isJira = (t: TrackerConfig): t is JiraTrackerConfig => t.kind === 'jira'
export const isQuest = (t: TrackerConfig): t is QuestTrackerConfig => t.kind === 'quest'

/** The project key a JQL query is about ("PROJ" for "project = PROJ AND …"). */
export const jqlProject = (jql: string): string | null => jql.match(/project\s*=\s*"?(\w+)/i)?.[1]?.toUpperCase() ?? null

const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is missing`)
  return v.trim()
}

/** Read and check trackers.json; throws with a message for the user. */
export function parseTrackersFile(raw: unknown): TrackersFile {
  const o = (raw ?? {}) as Record<string, unknown>
  if (!Array.isArray(o.trackers)) throw new Error('"trackers" must be a list')
  const seen = new Set<string>()
  const owner = new Map<string, string>()
  const trackers = o.trackers.map((x, n): TrackerConfig => {
    const t = (x ?? {}) as Record<string, unknown>
    const id = str(t.id, `trackers[${n}].id`)
    if (!ID.test(id)) throw new Error(`Tracker id "${id}": lower-case letters, digits, - and _ only`)
    if (seen.has(id)) throw new Error(`Two trackers have the id "${id}"`)
    seen.add(id)
    const kind = str(t.kind, `${id}: kind`)
    const prefixes = Array.isArray(t.prefixes) ? t.prefixes.map((p) => String(p).toUpperCase()) : []
    for (const p of prefixes) {
      if (!PREFIX.test(p)) throw new Error(`${id}: "${p}" is not a key prefix`)
      if (owner.has(p)) throw new Error(`The prefix ${p} belongs to both ${owner.get(p)} and ${id}`)
      owner.set(p, id)
    }
    if (kind === 'quest') {
      const url = str(t.url, `${id}: url`).replace(/\/+$/, '')
      if (!/^https?:\/\/[^/]+/.test(url)) throw new Error(`${id}: url must start with http:// or https://`)
      const board = t.board == null || t.board === '' ? null : Number(t.board)
      if (board !== null && !Number.isInteger(board)) throw new Error(`${id}: board must be a board id (a number)`)
      return {
        id,
        kind: 'quest',
        name: typeof t.name === 'string' && t.name ? t.name : 'QUEST',
        url,
        board,
        prefixes,
        ...(typeof t.tokenFile === 'string' && t.tokenFile ? { tokenFile: t.tokenFile } : {}),
        ...(t.auth === 'oauth' ? { auth: 'oauth' as const } : {}),
        ...(t.sessions === false ? { sessions: false as const } : {})
      }
    }
    if (kind !== 'jira') return { ...t, id, kind, name: typeof t.name === 'string' && t.name ? t.name : kind, prefixes }
    const missing = [typeof t.board === 'number' || /^\d+$/.test(String(t.board ?? '')) ? null : 'board', typeof t.jql === 'string' && t.jql.trim() ? null : 'jql'].filter(Boolean)
    if (missing.length) throw new Error(`${id}: set ${missing.join(' and ')} (the Jira board id and the query for the sprint board)`)
    const jql = String(t.jql).trim()
    const project = jqlProject(jql)
    return {
      id,
      kind: 'jira',
      name: typeof t.name === 'string' && t.name ? t.name : 'Jira',
      site: str(t.site, `${id}: site`).replace(/\/+$/, ''),
      email: str(t.email, `${id}: email`),
      board: Number(t.board),
      jql,
      backlogJql:
        t.backlogJql === null || t.backlogJql === ''
          ? null
          : typeof t.backlogJql === 'string'
            ? t.backlogJql
            : project
              ? backlogFor(project)
              : null,
      prefixes: prefixes.length || !project ? prefixes : [project],
      ...(typeof t.tokenFile === 'string' && t.tokenFile ? { tokenFile: t.tokenFile } : {}),
      ...(t.sessions === false ? { sessions: false as const } : {})
    }
  })
  const extensions = o.extensions && typeof o.extensions === 'object' ? { ...(o.extensions as Record<string, unknown>) } : {}
  return { trackers, projectsDir: typeof o.projectsDir === 'string' && o.projectsDir ? o.projectsDir : DEFAULT_PROJECTS_DIR, extensions }
}

/** trackers.json with one more tracker; everything else in the file stays as it is. Throws when it clashes. */
export function withTracker(raw: unknown, entry: Record<string, unknown>): Record<string, unknown> {
  const o = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}
  const out = { ...o, trackers: [...(Array.isArray(o.trackers) ? o.trackers : []), entry] }
  parseTrackersFile(out)
  return out
}

/** trackers.json without the tracker `id`, and that tracker's entry as it was; the rest of the file stays. */
export function withoutTracker(raw: unknown, id: string): { next: Record<string, unknown>; removed: Record<string, unknown> } {
  const o = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}
  const list = Array.isArray(o.trackers) ? (o.trackers as Record<string, unknown>[]) : []
  const removed = list.find((t) => t?.id === id)
  if (!removed) throw new Error(`No tracker "${id}" in trackers.json`)
  return { next: { ...o, trackers: list.filter((t) => t !== removed) }, removed }
}

/** trackers.json with the tracker's `sessions` switch set; on drops the field, since on is the default. */
export function withSessions(raw: unknown, id: string, on: boolean): Record<string, unknown> {
  const o = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}
  const list = Array.isArray(o.trackers) ? (o.trackers as Record<string, unknown>[]) : []
  if (!list.some((t) => t?.id === id)) throw new Error(`No tracker "${id}" in trackers.json`)
  const out = {
    ...o,
    trackers: list.map((t) => {
      if (t?.id !== id) return t
      const { sessions: _, ...rest } = t
      return on ? rest : { ...rest, sessions: false }
    })
  }
  parseTrackersFile(out)
  return out
}

/** A board the sessions' ticket tools may use, as the daemon lists it: no secrets, no URLs. */
export interface TicketBoard {
  id: string
  name: string
  kind: 'quest' | 'jira'
  prefixes: string[]
}

/** The boards open to sessions: QUEST and Jira boards whose switch is on. A file that does not parse opens none. */
export function ticketBoards(raw: unknown): TicketBoard[] {
  let file: TrackersFile
  try {
    file = parseTrackersFile(raw)
  } catch {
    return []
  }
  return file.trackers
    .filter((t): t is JiraTrackerConfig | QuestTrackerConfig => (isJira(t) || isQuest(t)) && t.sessions !== false)
    .map((t) => ({ id: t.id, name: t.name, kind: t.kind, prefixes: [...t.prefixes] }))
}

/** `base`, or `base-2`, `base-3` … when that id is taken. */
export function freeId(raw: unknown, base: string): string {
  const list = (raw as { trackers?: unknown } | null)?.trackers
  const taken = new Set(Array.isArray(list) ? list.map((t) => (t as { id?: unknown })?.id) : [])
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

/**
 * jiradash's config.toml (already parsed) as trackers.json, plus where its token file is. Keeps its own
 * defaults where they are not personal: token in ~/.config/jiradash/token, `backlog_jql = ""` turns the
 * backlog off. Board and query must be in the toml; when they are not, trackers.json says so on the board.
 */
export function fromJiradash(toml: Record<string, unknown>): { file: Record<string, unknown>; tokenFile: string } {
  const j = (toml.jira ?? {}) as Record<string, unknown>
  const c = (toml.claude ?? {}) as Record<string, unknown>
  if (!j.site || !j.email) throw new Error('[jira] site and email missing in the config')
  const jql = typeof j.jql === 'string' ? j.jql : undefined
  const project = jql ? jqlProject(jql) : null
  const jira = {
    id: 'jira',
    kind: 'jira',
    name: 'Jira',
    site: String(j.site).replace(/\/+$/, ''),
    email: String(j.email),
    ...(j.board != null ? { board: Number(j.board) } : {}),
    ...(jql ? { jql } : {}),
    ...(j.backlog_jql === '' ? { backlogJql: null } : typeof j.backlog_jql === 'string' ? { backlogJql: j.backlog_jql } : {}),
    prefixes: project ? [project] : []
  }
  return {
    file: { trackers: [jira], projectsDir: String(c.projects_dir ?? DEFAULT_PROJECTS_DIR), extensions: {} },
    tokenFile: String(j.token_file ?? '~/.config/jiradash/token')
  }
}
