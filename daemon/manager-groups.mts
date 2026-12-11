// The manager and topic groups (shared/groups.mts): when to ask it for a grouping, the `group` proposal it makes,
// and applying one. Kept apart from daemon/manager.mts, which only calls in here.
import { readFile, rename, writeFile } from 'node:fs/promises'
import type { Session, UndoStep } from '../shared/protocol.ts'
import { type GroupPlan, groupMembership, ungroupedLeads, UNGROUPED_MAX } from '../shared/groups.mts'
import { cleanName, findProject, membership, type Project, type TopicGroup } from '../shared/projects.mts'
import { type ManagerEvent, quote } from '../shared/manager.mts'

/** What the manager needs of the daemon's projects. */
export interface GroupHooks {
  list: () => Project[]
  /** Applies a plan to a project's groups; returns the groups of every project as they were before. */
  apply: (project: string, plan: GroupPlan[]) => Promise<Map<string, TopicGroup[]>>
  /** Puts a project's groups back. */
  set: (project: string, groups: TopicGroup[]) => Promise<void>
  /** Tells the apps what changed, with its undo (a project-change toast). */
  told: (by: Session, text: string, undo: UndoStep[]) => void
}

/** Groups in one proposal, at most. */
const GROUPS_MAX = 12
/** A project is asked about again only once this many ungrouped sessions are new since the last ask. */
const NEW_MIN = 3
const TOLD_MAX = 500

type Facts = { asked: Record<string, string[]>; told: string[] }

const label = (s: Pick<Session, 'id' | 'key' | 'name'>): string => `${quote(s.key && s.key !== s.name ? `${s.key} ${s.name}` : s.name, 80)} (${s.id})`

export class GroupWatch {
  private facts: Facts = { asked: {}, told: [] }
  private readonly file: string
  private readonly hooks: GroupHooks
  private readonly list: () => Session[]
  private readonly now: () => number

  constructor(o: { file: string; hooks: GroupHooks; sessions: () => Session[]; now: () => number }) {
    this.file = o.file
    this.hooks = o.hooks
    this.list = o.sessions
    this.now = o.now
  }

  async load(): Promise<void> {
    try {
      const v = JSON.parse(await readFile(this.file, 'utf8')) as Partial<Facts>
      this.facts = { asked: v.asked && typeof v.asked === 'object' ? v.asked : {}, told: Array.isArray(v.told) ? v.told : [] }
    } catch {
      /* none yet */
    }
  }

  private save(): void {
    const tmp = `${this.file}.tmp`
    void writeFile(tmp, JSON.stringify(this.facts))
      .then(() => rename(tmp, this.file))
      .catch((e: Error) => console.error(`larp: manager: groups: ${e.message}`))
  }

  /**
   * After a session finished a turn or appeared: a line for the manager when its project has more than
   * UNGROUPED_MAX sessions in no group (once per lot: a dismissed card does not come back until NEW_MIN more
   * come), or when a session finished its first turn in no group of a project that has groups.
   */
  check(s: Session): ManagerEvent[] {
    if (s.manager || s.archived || s.parent) return []
    const projects = this.hooks.list()
    if (!projects.length) return []
    const all = this.list()
    const of = membership(all, projects)
    const pid = of.get(s.id) ?? null
    const p = projects.find((x) => x.id === pid)
    if (!p) return []
    const inGroup = groupMembership(all, projects, of)
    if (inGroup.has(s.id)) return []
    const loose = ungroupedLeads(all, p.id, of, inGroup)
    const asked = new Set(this.facts.asked[p.id] ?? [])
    const fresh = loose.filter((x) => !asked.has(x.id))
    const at = this.now()
    if (loose.length > UNGROUPED_MAX && (!asked.size || fresh.length >= NEW_MIN)) {
      this.facts.asked[p.id] = loose.map((x) => x.id)
      for (const x of loose) this.tell(x.id)
      this.save()
      const groups = p.groups?.length ? ` Its groups now: ${p.groups.map((g) => quote(g.name, 40)).join(', ')}.` : ''
      return [
        {
          id: `project:${p.id}`,
          k: 'groups',
          at,
          subject: 'project',
          name: p.name,
          text: `has ${loose.length} sessions in no topic group: ${loose.map(label).join('; ')}.${groups} If they fall into clear topics, propose action group (project, groups: names with their session ids, why). Leave out sessions that fit no topic.`
        }
      ]
    }
    if (!p.groups?.length || this.facts.told.includes(s.id)) return []
    this.tell(s.id)
    this.save()
    return [
      {
        id: `project:${p.id}:${s.id}`,
        k: 'groups',
        at,
        subject: 'project',
        name: p.name,
        text: `has a new session in no topic group: ${label(s)}${s.last?.text ? `, ${quote(s.last.text, 160)}` : ''}. Its groups: ${p.groups.map((g) => quote(g.name, 40)).join(', ')}. Only if it clearly belongs to one, propose action group with that group's name and this session.`
      }
    ]
  }

  private tell(id: string): void {
    if (this.facts.told.includes(id)) return
    this.facts.told.push(id)
    if (this.facts.told.length > TOLD_MAX) this.facts.told.splice(0, this.facts.told.length - TOLD_MAX)
  }

  /** A `group` proposal's facts, checked: the project, and each group's name and lead sessions in that project. */
  plan(a: Record<string, unknown>): { project: Project; groups: GroupPlan[] } {
    const ref = typeof a.project === 'string' ? a.project.trim() : ''
    if (!ref) throw new Error('project missing: the project whose sessions it groups')
    const project = findProject(this.hooks.list(), ref)
    if (!Array.isArray(a.groups) || !a.groups.length) throw new Error('groups missing: a list of {name, sessions}')
    if (a.groups.length > GROUPS_MAX) throw new Error(`groups: at most ${GROUPS_MAX}`)
    const all = this.list()
    const of = membership(all, this.hooks.list())
    const seen = new Set<string>()
    const groups: GroupPlan[] = []
    for (const raw of a.groups as unknown[]) {
      const g = raw as Record<string, unknown>
      const name = g && typeof g.name === 'string' ? cleanName(g.name) : ''
      if (!name) throw new Error('every group needs a name')
      if (groups.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new Error(`the group ${name} is in the list twice`)
      const refs = Array.isArray(g.sessions) ? g.sessions : []
      if (!refs.length) throw new Error(`${name}: no sessions`)
      const ids: string[] = []
      for (const r of refs) {
        const s = typeof r === 'string' ? all.find((x) => x.id === r || x.key === r) : undefined
        if (!s) throw new Error(`${name}: no session ${JSON.stringify(r)}`)
        if (s.manager || s.archived) throw new Error(`${name}: ${s.key ?? s.name} is ${s.manager ? 'the manager' : 'archived'}`)
        if (s.parent && all.some((x) => x.id === s.parent)) throw new Error(`${name}: ${s.key ?? s.name} is a helper and goes with its lead`)
        if (of.get(s.id) !== project.id) throw new Error(`${name}: ${s.key ?? s.name} is not in ${project.name}`)
        if (seen.has(s.id)) throw new Error(`${s.key ?? s.name} is in two groups`)
        seen.add(s.id)
        ids.push(s.id)
      }
      groups.push({ name, sessions: ids })
    }
    return { project, groups }
  }

  /**
   * Apply a plan as it stands now: sessions gone, archived or moved to another project since are left out. Returns
   * the groups before (for the Undo) and what it did in a few words, or null when nothing is left to do.
   */
  async apply(projectId: string, plan: GroupPlan[]): Promise<{ before: Map<string, TopicGroup[]>; text: string; project: Project } | null> {
    const projects = this.hooks.list()
    const project = projects.find((p) => p.id === projectId)
    if (!project) throw new Error('that project is gone')
    const all = this.list()
    const of = membership(all, projects)
    const ok = (id: string): boolean => {
      const s = all.find((x) => x.id === id)
      return !!s && !s.archived && of.get(id) === projectId
    }
    const now = plan.map((g) => ({ name: g.name, sessions: g.sessions.filter(ok) })).filter((g) => g.sessions.length)
    if (!now.length) return null
    const before = await this.hooks.apply(projectId, now)
    const n = now.reduce((t, g) => t + g.sessions.length, 0)
    // The names as the groups have them: a plan's "bow weapons" filled "Bow weapons".
    const had = (name: string): string => project.groups?.find((g) => g.name.toLowerCase() === name.toLowerCase())?.name ?? name
    return { before, project, text: `sorted ${n} session${n === 1 ? '' : 's'} in ${project.name} into ${now.map((g) => had(g.name)).join(', ')}` }
  }

  /** The steps that put the groups back, for a project-change toast. */
  static undoSteps(before: Map<string, TopicGroup[]>): UndoStep[] {
    return [...before].map(([pid, groups]) => ({ method: 'PUT' as const, path: `/projects/${pid}/groups`, body: { groups } }))
  }
}
