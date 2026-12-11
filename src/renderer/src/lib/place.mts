// Where a new session goes: a project (and one of its folders), optionally one of its topic groups, or a folder in no
// project, or "No folder". The start forms (the empty pane's quick start and the New session dialog) offer the
// projects first, ordered by their sessions' latest activity. Pure, so node --test runs it.
import type { Session } from '../../../../shared/protocol'
import { byFolder, inside, type Project } from '../../../../shared/projects.mts'

export interface Place {
  /** A project id; null: none. */
  project: string | null
  /** A topic group of that project; null: none. */
  group: string | null
  /** The folder the session runs in; null: "No folder" (Settings → Projects), also for a project without folders. */
  dir: string | null
}

export const NOWHERE: Place = { project: null, group: null, dir: null }

type Active = Pick<Session, 'id' | 'createdAt'> & Partial<Pick<Session, 'activeAt' | 'manager'>>

const when = (s: Active): number => Date.parse(s.activeAt ?? s.createdAt) || 0

/** The projects, the one with the most recent session activity first; projects without sessions keep their sidebar order. */
export function rankProjects(projects: readonly Project[], sessions: readonly Active[], of: ReadonlyMap<string, string | null>): Project[] {
  const latest = new Map<string, number>()
  for (const s of sessions) {
    const p = of.get(s.id)
    if (!p || s.manager) continue
    latest.set(p, Math.max(latest.get(p) ?? 0, when(s)))
  }
  return [...projects].sort((a, b) => (latest.get(b.id) ?? 0) - (latest.get(a.id) ?? 0) || a.order - b.order || a.name.localeCompare(b.name))
}

/**
 * The place as far as it still holds: a project that is gone drops out with its group, a group that is gone drops
 * out, and a folder outside the project's folders becomes the project's main folder. Null for nothing usable.
 */
export function settle(want: Partial<Place> | null | undefined, projects: readonly Project[], missing: ReadonlySet<string> = new Set()): Place | null {
  if (!want) return null
  const dir = typeof want.dir === 'string' && want.dir && !missing.has(want.dir) ? want.dir : null
  const p = want.project ? projects.find((x) => x.id === want.project) : undefined
  if (!p) {
    if (want.project || (want.dir && !dir)) return null
    // A folder that a project holds by now is in that project.
    return dir ? { ...placeOfDir(dir, projects), group: null } : { ...NOWHERE }
  }
  const group = want.group && p.groups?.some((g) => g.id === want.group) ? want.group : null
  return { project: p.id, group, dir: dir && p.folders.some((f) => inside(dir, f)) ? dir : mainFolder(p, missing) }
}

/** A project's main folder: its first one that exists. Null when it has none, so the session runs in the "No folder" one. */
export const mainFolder = (p: Project, missing: ReadonlySet<string> = new Set()): string | null => p.folders.find((f) => !missing.has(f)) ?? null

/** The project a folder belongs to, as a place: the session would land there by its folder anyway. */
export const placeOfDir = (dir: string, projects: readonly Project[]): Place => {
  const project = byFolder({ id: '', dir }, projects)
  return { project, group: null, dir }
}

/** The first of the candidates that still holds: entry context, the session split from, the last start; else none. */
export function firstPlace(
  candidates: readonly (Partial<Place> | null | undefined)[],
  projects: readonly Project[],
  missing: ReadonlySet<string> = new Set()
): Place {
  for (const c of candidates) {
    const p = settle(c, projects, missing)
    if (p) return p
  }
  return { ...NOWHERE }
}

/** The place of a running session: its project, its group, its folder (its repo when it works in a ticket worktree). */
export function placeOfSession(
  s: Pick<Session, 'id' | 'dir'> & Partial<Pick<Session, 'worktree'>>,
  of: ReadonlyMap<string, string | null>,
  groups: ReadonlyMap<string, string>
): Partial<Place> {
  return { project: of.get(s.id) ?? null, group: groups.get(s.id) ?? null, dir: s.worktree?.repo ?? s.dir }
}

type Keyed = Active & Pick<Session, 'dir'> & Partial<Pick<Session, 'key' | 'parent' | 'worktree'>>

/**
 * Where a ticket's session goes. Boards are not linked to projects by hand, so the link comes from use: the ticket's
 * latest session (its project and group), else the project holding the folder the ticket was last started in, else
 * the project of the latest session of a ticket with the same prefix (ACME-12 → ACME). Null: nothing known.
 */
export function placeOfTicket(
  key: string,
  o: {
    sessions: readonly Keyed[]
    of: ReadonlyMap<string, string | null>
    groups: ReadonlyMap<string, string>
    projects: readonly Project[]
    suggested?: string | null
  }
): Partial<Place> | null {
  const leads = o.sessions.filter((s) => s.key && !s.parent && !s.manager).sort((a, b) => when(b) - when(a))
  const own = leads.find((s) => s.key === key && o.of.get(s.id))
  if (own) return placeOfSession(own, o.of, o.groups)
  if (o.suggested) {
    const project = byFolder({ id: '', dir: o.suggested }, o.projects)
    if (project) return { project, group: null, dir: o.suggested }
  }
  const prefix = key.replace(/-\d+$/, '-')
  const kin = leads.find((s) => s.key!.startsWith(prefix) && o.of.get(s.id))
  return kin ? { project: o.of.get(kin.id) ?? null, group: null, dir: null } : null
}

/** "Other folder …": the folders found that no project holds and that are not the "No folder" one, at most `limit`. */
export function otherFolders(found: readonly { dir: string }[], projects: readonly Project[], noFolder: string | null, limit = 4): string[] {
  const out: string[] = []
  for (const f of found) {
    if (out.length >= limit) break
    if (f.dir === noFolder || out.includes(f.dir) || byFolder({ id: '', dir: f.dir }, projects)) continue
    out.push(f.dir)
  }
  return out
}

/** The sessions' folders and when they were last active, for main's "Other folder …" list. Not the manager's. */
export function seenFolders(sessions: readonly Keyed[]): { dir: string; at: number }[] {
  return sessions.filter((s) => !s.manager && !s.parent).map((s) => ({ dir: s.worktree?.repo ?? s.dir, at: when(s) }))
}

/** The last place a start went to (localStorage), the default when a form opens without context. */
export const PLACE_KEY = 'larp.new-session.place'

export function parsePlace(raw: string | null): Partial<Place> | null {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    const o = v as Record<string, unknown>
    const str = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
    return { project: str(o.project), group: str(o.group), dir: str(o.dir) }
  } catch {
    return null
  }
}
