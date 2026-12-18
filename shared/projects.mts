// Projects: named groups of sessions for the sidebar. The daemon keeps the list in projects.json (config dir);
// which project a session is in is worked out here, from its folders, its lead and its manual choice, so the app,
// `larp ls` and the MCP `sessions` tool agree. Pure, so node --test and the renderer can run it.
import type { Session } from './protocol.ts'

/** The colours a project can have. styles.css maps each to the colour scheme's own tokens ([data-pc]). */
export const COLORS = ['blue', 'violet', 'teal', 'green', 'orange', 'red'] as const
export type ProjectColor = (typeof COLORS)[number]

export interface Project {
  id: string
  /** Client-attached node id owning this project ('local' or remote node UUID). */
  nodeId?: string
  name: string
  color: ProjectColor
  /** Absolute folders, `~` expanded. A session in one of them, or in a worktree of a repo in one, belongs here. */
  folders: string[]
  /** Place in the sidebar, 0 first. */
  order: number
  /** Folded in the sidebar. */
  collapsed?: boolean
  /** Topic groups inside the project (shared/groups.mts), in their sidebar order. Missing: none. */
  groups?: TopicGroup[]
}

/**
 * A named group of a project's sessions in the sidebar. It only orders the project's own sessions: a session listed
 * here shows in it while the project's membership rules put it in this project. Helpers go with their lead.
 */
export interface TopicGroup {
  id: string
  name: string
  /** Lead session ids, in the order they were added. */
  sessions: string[]
  /** The user's fold: true or false. Missing: folded only while every session in it is done. */
  collapsed?: boolean
}

/** What a PATCH may change. */
export type ProjectPatch = Partial<Pick<Project, 'name' | 'color' | 'folders' | 'collapsed'>>

/** Session.project in a PATCH: this drops the manual choice, so the folders decide again. */
export const AUTO = 'auto'

export const isColor = (v: unknown): v is ProjectColor => typeof v === 'string' && (COLORS as readonly string[]).includes(v)

/** A Windows path: a drive letter or a UNC share. The renderer runs on the daemon's machine, so this needs no platform check. */
const isWinPath = (p: string): boolean => /^[A-Za-z]:([\\/]|$)/.test(p) || /^\\\\[^\\]/.test(p)

/**
 * A folder as projects keep it: `~` expanded, `.` and `..` resolved, no trailing slash. Windows paths come out as
 * `C:\x\y` (upper-case drive, backslashes, as Node builds them), whichever form went in. Null for a path that is not
 * absolute after the `~`. String work only, so the renderer can use it too.
 */
export function normFolder(p: string, home: string): string | null {
  let t = p.trim()
  if (t === '~' || t.startsWith('~/') || (isWinPath(home) && t.startsWith('~\\'))) t = home.replace(/[\\/]+$/, '') + t.slice(1)
  const win = isWinPath(t)
  if (!win && !t.startsWith('/')) return null
  const unc = t.startsWith('\\\\')
  const out: string[] = []
  for (const seg of (win ? t.slice(2) : t).split(win ? /[\\/]/ : '/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') out.pop()
    else out.push(seg)
  }
  if (!win) return '/' + out.join('/')
  return unc ? `\\\\${out.join('\\')}` : `${t[0].toUpperCase()}:\\${out.join('\\')}`
}

/** A path for comparing: Windows paths with forward slashes and in lower case, since NTFS ignores case. */
const cmpKey = (p: string): string => (isWinPath(p) ? p.replace(/\\/g, '/').toLowerCase() : p)

/** Whether `path` is `folder` or lies inside it, by whole path segments: acme-api-wt is not inside acme-api. */
export function inside(path: string, folder: string): boolean {
  const k = cmpKey(folder)
  const f = k.length > 1 ? k.replace(/\/+$/, '') : k
  const q = cmpKey(path)
  const p = q.length > 1 ? q.replace(/\/+$/, '') : q
  return p === f || p.startsWith(f === '/' ? '/' : `${f}/`)
}

type Placed = Pick<Session, 'id' | 'dir'> & Partial<Pick<Session, 'cwd' | 'worktree' | 'repo' | 'parent' | 'project' | 'archived'>>

/** The paths a session is matched on: its folder, where it works now, its worktree and that worktree's main repo. */
export function pathsOf(s: Placed): string[] {
  return [s.dir, s.cwd, s.worktree?.path, s.worktree?.repo, s.repo].filter((x): x is string => !!x)
}

/** The project whose folder holds one of the session's paths. The longest such folder wins; null: none does. */
export function byFolder(s: Placed, projects: readonly Project[]): string | null {
  let best: { id: string; len: number; order: number } | null = null
  const paths = pathsOf(s)
  for (const p of projects)
    for (const f of p.folders)
      if (paths.some((x) => inside(x, f)) && (!best || f.length > best.len || (f.length === best.len && p.order < best.order)))
        best = { id: p.id, len: f.length, order: p.order }
  return best?.id ?? null
}

/** The session's own project, before its lead's counts: its manual choice, else its folders. */
export function ownProject(s: Placed, projects: readonly Project[]): string | null {
  if (s.project === null) return null
  if (typeof s.project === 'string' && projects.some((p) => p.id === s.project)) return s.project
  return byFolder(s, projects)
}

/**
 * Every session's project id (null: Other). A helper is in its lead's project, as long as its lead is in the list;
 * a manual choice beats the folders, and one that names a project that is gone counts as none.
 */
export function membership(sessions: readonly Placed[], projects: readonly Project[]): Map<string, string | null> {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const own = new Map<string, string | null>()
  const out = new Map<string, string | null>()
  const ownOf = (s: Placed): string | null => {
    if (!own.has(s.id)) own.set(s.id, ownProject(s, projects))
    return own.get(s.id)!
  }
  for (const s of sessions) {
    let top = s
    const seen = new Set([s.id])
    while (top.parent && byId.has(top.parent) && !seen.has(top.parent)) {
      seen.add(top.parent)
      top = byId.get(top.parent)!
    }
    out.set(s.id, ownOf(top))
  }
  return out
}

/** The projects in their sidebar order. */
export const sortProjects = (list: readonly Project[]): Project[] => [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))

/** The colour a new project gets: the first one no project has yet, else by count. */
export function nextColor(list: readonly Project[]): ProjectColor {
  return COLORS.find((c) => !list.some((p) => p.color === c)) ?? COLORS[list.length % COLORS.length]
}

/**
 * The repo a session's work belongs to: a ticket worktree's main checkout, else the main checkout of the folder it
 * works in. Null outside a repo. A session from a daemon that did not look yet (`repo` missing) counts by its folder.
 */
export function repoRoot(s: Placed): string | null {
  if (s.worktree?.repo) return s.worktree.repo
  return s.repo === undefined ? s.dir : s.repo
}

const baseName = (p: string): string => p.split('/').filter(Boolean).pop() ?? p

/**
 * What the first-run suggestion makes: one project per repo among the sessions that are not archived, leads only
 * (a helper goes where its lead goes), most sessions first. A session outside any repo (one started with "No folder")
 * adds none: a project on a shared parent folder would hold every repo in it.
 */
export function suggestProjects(sessions: readonly Placed[]): { name: string; folders: string[] }[] {
  // A session whose repo the daemon has not looked up yet (just started, or the daemon is still at it after an
  // upgrade): its folder could be a subfolder or no repo at all, so no suggestion until every one is known.
  if (sessions.some((s) => !s.archived && !s.parent && s.repo === undefined && !s.worktree?.repo)) return []
  const ids = new Set(sessions.map((s) => s.id))
  const count = new Map<string, number>()
  for (const s of sessions) {
    if (s.archived || (s.parent && ids.has(s.parent))) continue
    const r = repoRoot(s)
    if (r) count.set(r, (count.get(r) ?? 0) + 1)
  }
  const roots = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r]) => r)
  // Two repos with the same folder name get their parent's name too.
  const names = roots.map(baseName)
  return roots.map((r, i) => ({
    name: names.filter((n) => n === names[i]).length > 1 ? `${baseName(r.slice(0, r.length - names[i].length))}/${names[i]}` : names[i],
    folders: [r]
  }))
}

/** projects.json as read: every entry checked. Throws on anything that is not a list of projects. */
export function parseProjects(v: unknown): Project[] {
  if (!Array.isArray(v)) throw new Error('not a list')
  return v.map((x, i) => {
    const p = x as Record<string, unknown>
    if (!p || typeof p !== 'object') throw new Error(`entry ${i} is not an object`)
    if (typeof p.id !== 'string' || !p.id) throw new Error(`entry ${i}: id missing`)
    if (typeof p.name !== 'string') throw new Error(`entry ${i}: name missing`)
    if (!Array.isArray(p.folders) || !p.folders.every((f) => typeof f === 'string')) throw new Error(`entry ${i}: folders is not a list of paths`)
    return {
      id: p.id,
      name: p.name,
      color: isColor(p.color) ? p.color : COLORS[i % COLORS.length],
      folders: p.folders as string[],
      order: typeof p.order === 'number' ? p.order : i,
      ...(p.collapsed === true ? { collapsed: true } : {}),
      ...(Array.isArray(p.groups) && p.groups.length ? { groups: parseGroups(p.groups) } : {})
    }
  })
}

/** A project's groups as kept: entries without an id or a name are dropped, a session is in one group at most. */
export function parseGroups(v: unknown): TopicGroup[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  const ids = new Set<string>()
  const out: TopicGroup[] = []
  for (const x of v) {
    const g = x as Record<string, unknown>
    if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !g.id || ids.has(g.id)) continue
    const name = typeof g.name === 'string' ? cleanName(g.name) : ''
    if (!name) continue
    ids.add(g.id)
    const sessions: string[] = []
    for (const id of Array.isArray(g.sessions) ? g.sessions : [])
      if (typeof id === 'string' && id && !seen.has(id)) {
        seen.add(id)
        sessions.push(id)
      }
    out.push({ id: g.id, name, sessions, ...(typeof g.collapsed === 'boolean' ? { collapsed: g.collapsed } : {}) })
  }
  return out
}

/** A project name as kept: one line, trimmed, at most 60 characters. */
export const cleanName = (n: string): string => n.replace(/\s+/g, ' ').trim().slice(0, 60)

/**
 * The project `ref` names: its id, or its name in any case. Throws when none matches, or when the name fits more
 * than one (then only the id will do), so a tool or command never acts on a guess.
 */
export function findProject(list: readonly Project[], ref: string): Project {
  const r = ref.trim()
  const byId = list.find((p) => p.id === r)
  if (byId) return byId
  const named = list.filter((p) => p.name.toLowerCase() === r.toLowerCase())
  if (named.length === 1) return named[0]
  if (named.length > 1) throw new Error(`more than one project is named ${r} (${named.map((p) => p.id).join(', ')}): give the id`)
  throw new Error(`no project named ${r}${list.length ? ` (projects: ${list.map((p) => p.name).join(', ')})` : ' (there are no projects)'}`)
}

/** Where a move puts a session: a project's id, null for none ("other", "none"), or AUTO ("auto") for its folders' one. */
export function moveTarget(list: readonly Project[], ref: string): string | null {
  const r = ref.trim().toLowerCase()
  if (r === AUTO || r === 'automatic') return AUTO
  if ((r === 'other' || r === 'none') && !list.some((p) => p.name.toLowerCase() === r)) return null
  return findProject(list, ref).id
}
