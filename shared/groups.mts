// Topic groups inside a project (Project.groups in projects.json): which group a session shows in, when a finished
// session stops showing there, and the changes a move, a delete or a manager's proposal make. Pure, so the daemon,
// the MCP tools and the renderer agree on it.
import type { Session } from './protocol.ts'
import { cleanName, type Project, type TopicGroup } from './projects.mts'

type Placed = Pick<Session, 'id'> & Partial<Pick<Session, 'parent' | 'archived' | 'archivedAt' | 'manager'>>

/** The top lead of a session among `byId`: itself when it has no lead there. */
export function rootOf(s: Placed, byId: ReadonlyMap<string, Placed>): Placed {
  let top = s
  const seen = new Set([s.id])
  while (top.parent && byId.has(top.parent) && !seen.has(top.parent)) {
    seen.add(top.parent)
    top = byId.get(top.parent)!
  }
  return top
}

/**
 * Every session's group id. A lead counts in a group of its project only (`of`: shared/projects.mts membership), so
 * a session moved to another project leaves its old group without a write. A helper shows with its lead.
 */
export function groupMembership(sessions: readonly Placed[], projects: readonly Project[], of: ReadonlyMap<string, string | null>): Map<string, string> {
  const out = new Map<string, string>()
  const where = new Map<string, string>()
  for (const p of projects) for (const g of p.groups ?? []) for (const id of g.sessions) if (of.get(id) === p.id && !where.has(id)) where.set(id, g.id)
  if (!where.size) return out
  const byId = new Map(sessions.map((s) => [s.id, s]))
  for (const s of sessions) {
    const g = where.get(rootOf(s, byId).id)
    if (g) out.set(s.id, g)
  }
  return out
}

// ---- Done: a finished session stays in its group for a while, then goes to Archived

export type DoneKeep = 'off' | 'day' | 'nextday' | 'week'
export const DONE_KEEP: { id: DoneKeep; label: string }[] = [
  { id: 'off', label: 'No, straight to Archived' },
  { id: 'day', label: 'Until the end of the day' },
  { id: 'nextday', label: 'Until the end of the next day' },
  { id: 'week', label: 'For a week' }
]
export const isDoneKeep = (v: unknown): v is DoneKeep => DONE_KEEP.some((x) => x.id === v)

/**
 * When a session was done (epoch ms), or null while it is not. Done is archived; a session archived before LARP
 * kept the time has none and counts as long gone.
 */
export function doneAt(s: Pick<Session, 'archived' | 'archivedAt'>): number | null {
  if (!s.archived || !s.archivedAt) return null
  const t = Date.parse(s.archivedAt)
  return Number.isFinite(t) ? t : null
}

/** Local midnight `days` days after the day of `t`. */
const midnightAfter = (t: number, days: number): number => {
  const d = new Date(t)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/** Until when a session done at `at` stays in its group. */
export function doneUntil(at: number, keep: DoneKeep): number {
  switch (keep) {
    case 'off':
      return at
    case 'day':
      return midnightAfter(at, 1)
    case 'week':
      return midnightAfter(at, 7)
    default:
      return midnightAfter(at, 2)
  }
}

/** A done session that still shows in its group now. */
export function lingers(s: Pick<Session, 'archived' | 'archivedAt'>, keep: DoneKeep, now: number): boolean {
  const at = doneAt(s)
  return at !== null && now < doneUntil(at, keep)
}

/** The next moment a lingering session leaves its group (one timer to it), or null. */
export function nextExpiry(list: readonly Pick<Session, 'archived' | 'archivedAt'>[], keep: DoneKeep, now: number): number | null {
  let next: number | null = null
  for (const s of list) {
    const at = doneAt(s)
    if (at === null) continue
    const until = doneUntil(at, keep)
    if (until > now && (next === null || until < next)) next = until
  }
  return next
}

/** A group's fold: the user's, else folded while it has sessions and every one is done. */
export const foldedGroup = (g: Pick<TopicGroup, 'collapsed'>, live: number, done: number): boolean => g.collapsed ?? (live === 0 && done > 0)

// ---- Changes

/** `ref` names a group of the list: its id or its name in any case. Throws when none or more than one fits. */
export function findGroup(groups: readonly TopicGroup[], ref: string): TopicGroup {
  const r = ref.trim()
  const byId = groups.find((g) => g.id === r)
  if (byId) return byId
  const named = groups.filter((g) => g.name.toLowerCase() === r.toLowerCase())
  if (named.length === 1) return named[0]
  if (named.length > 1) throw new Error(`more than one group is named ${r} (${named.map((g) => g.id).join(', ')}): give the id`)
  throw new Error(`no group named ${r}${groups.length ? ` (groups: ${groups.map((g) => g.name).join(', ')})` : ' (the project has no groups)'}`)
}

/** The groups without these sessions. The same list (by identity) when none was in it. */
export function withoutSessions(groups: readonly TopicGroup[], ids: readonly string[]): TopicGroup[] {
  const drop = new Set(ids)
  if (!groups.some((g) => g.sessions.some((x) => drop.has(x)))) return groups as TopicGroup[]
  return groups.map((g) => (g.sessions.some((x) => drop.has(x)) ? { ...g, sessions: g.sessions.filter((x) => !drop.has(x)) } : g))
}

/**
 * Put sessions in a group of a project (or in none of its groups: `group` null). A session is in one group at
 * most, so it leaves every other group first, in any project. Returns the projects whose groups changed.
 */
export function moveSessions(projects: readonly Project[], ids: readonly string[], project: string, group: string | null): Map<string, TopicGroup[]> {
  const out = new Map<string, TopicGroup[]>()
  for (const p of projects) {
    let gs = withoutSessions(p.groups ?? [], ids)
    if (p.id === project && group) {
      if (!gs.some((g) => g.id === group)) throw new Error('no such group')
      gs = gs.map((g) => (g.id === group ? { ...g, sessions: [...g.sessions, ...ids] } : g))
    }
    if (gs !== p.groups && JSON.stringify(gs) !== JSON.stringify(p.groups ?? [])) out.set(p.id, gs)
  }
  return out
}

/** One group of a proposal: a name (an existing group's, or a new one) and the lead sessions that go in it. */
export interface GroupPlan {
  name: string
  sessions: string[]
}

/**
 * A project's groups once a plan is applied: a name that matches a group (any case) fills that group, another
 * makes a new one at the end. Sessions leave the groups they were in. `newId` makes ids for new groups.
 */
export function applyPlan(groups: readonly TopicGroup[], plan: readonly GroupPlan[], newId: () => string): TopicGroup[] {
  const ids = plan.flatMap((x) => x.sessions)
  let out = withoutSessions(groups, ids).map((g) => ({ ...g }))
  for (const x of plan) {
    const name = cleanName(x.name)
    if (!name || !x.sessions.length) continue
    const g = out.find((y) => y.name.toLowerCase() === name.toLowerCase())
    if (g) g.sessions = [...g.sessions, ...x.sessions.filter((s) => !g.sessions.includes(s))]
    else out = [...out, { id: newId(), name, sessions: [...x.sessions] }]
  }
  return out
}

/** A new group's id. */
export const groupId = (rand: () => string): string => `g${rand().replace(/-/g, '').slice(0, 10)}`
export const GROUP_ID = /^g[0-9a-f]{10}$/

/** Leads of a project (not archived, not the manager) that are in none of its groups. */
export function ungroupedLeads<S extends Placed>(sessions: readonly S[], project: string, of: ReadonlyMap<string, string | null>, groups: ReadonlyMap<string, string>): S[] {
  const ids = new Set(sessions.map((s) => s.id))
  return sessions.filter((s) => !s.archived && !s.manager && !(s.parent && ids.has(s.parent)) && of.get(s.id) === project && !groups.has(s.id))
}

/** More than this many ungrouped sessions in a project: the manager proposes groups for them. */
export const UNGROUPED_MAX = 5
