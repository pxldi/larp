// The project list (shared/projects.mts), kept in <config dir>/projects.json the way sessions.json is kept:
// whole file to a temporary one and renamed, a broken file moved aside. Every change goes out to the apps as one
// `projects` event with the whole list.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { applyPlan, groupId, type GroupPlan, moveSessions, withoutSessions } from '../shared/groups.mts'
import { cleanName, isColor, nextColor, normFolder, parseGroups, parseProjects, type Project, type ProjectPatch, sortProjects, type TopicGroup } from '../shared/projects.mts'
import { Registry } from './registry.mts'
import type { Session, UndoStep } from '../shared/protocol.ts'
import type { GroupHooks } from './manager-groups.mts'

export class Projects {
  private list: Project[] = []
  private readonly registry: Registry<Project>
  private readonly path: string
  private readonly emit: (list: Project[]) => void
  private readonly home: string
  /** Something was saved: the last save at shutdown writes the file (a daemon without projects writes none). */
  private dirty = false

  constructor(path: string, emit: (list: Project[]) => void, home = homedir()) {
    this.path = path
    this.emit = emit
    this.home = home
    this.registry = new Registry<Project>(path, () => this.list, parseProjects)
  }

  async load(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    this.list = sortProjects(await this.registry.load())
  }

  all(): Project[] {
    return sortProjects(this.list)
  }

  find(id: string): Project | undefined {
    return this.list.find((p) => p.id === id)
  }

  private changed(): Promise<void> {
    // Orders stay 0..n-1, so a move is a swap and a new project goes last.
    this.list = sortProjects(this.list).map((p, i) => (p.order === i ? p : { ...p, order: i }))
    this.dirty = true
    this.emit(this.all())
    return this.registry.save()
  }

  /** Folders as projects keep them: absolute, `~` expanded, each once. Throws on one that is not absolute. */
  private folders(v: unknown): string[] {
    if (!Array.isArray(v)) throw new Error('folders: a list of absolute paths')
    const out: string[] = []
    for (const f of v) {
      const n = typeof f === 'string' ? normFolder(f, this.home) : null
      if (!n) throw new Error(`folders: ${JSON.stringify(f)} is not an absolute path`)
      if (!out.includes(n)) out.push(n)
    }
    return out
  }

  async add(b: Record<string, unknown>): Promise<Project> {
    const name = typeof b.name === 'string' ? cleanName(b.name) : ''
    if (!name) throw new Error('name missing')
    if (b.color !== undefined && !isColor(b.color)) throw new Error('color: not one of the palette')
    // An id comes with an undo of a delete: the project comes back as it was, for the overrides that name it.
    if (b.id !== undefined && (typeof b.id !== 'string' || !/^p[0-9a-f]{10}$/.test(b.id) || this.find(b.id))) throw new Error('id: taken or not a project id')
    const p: Project = {
      id: typeof b.id === 'string' ? b.id : `p${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      name,
      color: isColor(b.color) ? b.color : nextColor(this.list),
      folders: b.folders === undefined ? [] : this.folders(b.folders),
      order: this.list.length,
      // The undo of a delete brings its groups back too.
      ...(Array.isArray(b.groups) && b.groups.length ? { groups: parseGroups(b.groups) } : {})
    }
    this.list.push(p)
    await this.changed()
    return p
  }

  async update(id: string, b: Record<string, unknown>): Promise<Project> {
    const p = this.find(id)
    if (!p) throw new Error('no such project')
    const patch: ProjectPatch = {}
    if ('name' in b) {
      const name = typeof b.name === 'string' ? cleanName(b.name) : ''
      if (!name) throw new Error('name missing')
      patch.name = name
    }
    if ('color' in b) {
      if (!isColor(b.color)) throw new Error('color: not one of the palette')
      patch.color = b.color
    }
    if ('folders' in b) patch.folders = this.folders(b.folders)
    if ('collapsed' in b) patch.collapsed = b.collapsed === true
    const next: Project = { ...p, ...patch }
    if (!next.collapsed) delete next.collapsed
    this.list = this.list.map((x) => (x.id === id ? next : x))
    await this.changed()
    return this.find(id)!
  }

  /** The sidebar order: `ids` first to last; projects it leaves out keep their places after them. */
  async reorder(ids: unknown): Promise<Project[]> {
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) throw new Error('ids: a list of project ids')
    const at = new Map((ids as string[]).map((id, i) => [id, i]))
    const rest = this.list.filter((p) => !at.has(p.id))
    this.list = [
      ...this.list.filter((p) => at.has(p.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!),
      ...sortProjects(rest)
    ].map((p, i) => ({ ...p, order: i }))
    await this.changed()
    return this.all()
  }

  async remove(id: string): Promise<boolean> {
    if (!this.find(id)) return false
    this.list = this.list.filter((p) => p.id !== id)
    await this.changed()
    return true
  }

  // ---- Topic groups (shared/groups.mts)

  private need(id: string): Project {
    const p = this.find(id)
    if (!p) throw new Error('no such project')
    return p
  }

  private setGroupsOf(changes: Map<string, TopicGroup[]>): void {
    this.list = this.list.map((p) => {
      const gs = changes.get(p.id)
      if (!gs) return p
      const next: Project = { ...p, groups: gs }
      if (!gs.length) delete next.groups
      return next
    })
  }

  /** A project's groups as a list (a copy): what an undo puts back. */
  groupsOf(id: string): TopicGroup[] {
    return structuredClone(this.need(id).groups ?? [])
  }

  /** Replace a project's groups whole (an undo, a proposal applied). */
  async setGroups(id: string, groups: unknown): Promise<Project> {
    this.need(id)
    if (!Array.isArray(groups)) throw new Error('groups: a list')
    const gs = parseGroups(groups)
    // The ids it lists leave the other projects' groups, so a session is in one group at most.
    const ids = gs.flatMap((g) => g.sessions)
    const changes = new Map<string, TopicGroup[]>([[id, gs]])
    for (const p of this.list) if (p.id !== id && p.groups) changes.set(p.id, withoutSessions(p.groups, ids))
    this.setGroupsOf(changes)
    await this.changed()
    return this.find(id)!
  }

  async addGroup(id: string, b: Record<string, unknown>): Promise<TopicGroup> {
    const p = this.need(id)
    const name = typeof b.name === 'string' ? cleanName(b.name) : ''
    if (!name) throw new Error('name missing')
    if ((p.groups ?? []).some((g) => g.name.toLowerCase() === name.toLowerCase())) throw new Error(`${p.name} has a group named ${name} already`)
    const g: TopicGroup = { id: groupId(randomUUID), name, sessions: [] }
    this.setGroupsOf(new Map([[id, [...(p.groups ?? []), g]]]))
    const ids = Array.isArray(b.sessions) ? b.sessions.filter((x): x is string => typeof x === 'string') : []
    if (ids.length) this.setGroupsOf(moveSessions(this.list, ids, id, g.id))
    await this.changed()
    return this.find(id)!.groups!.find((x) => x.id === g.id)!
  }

  async updateGroup(id: string, gid: string, b: Record<string, unknown>): Promise<TopicGroup> {
    const p = this.need(id)
    const g = (p.groups ?? []).find((x) => x.id === gid)
    if (!g) throw new Error('no such group')
    const next: TopicGroup = { ...g }
    if ('name' in b) {
      const name = typeof b.name === 'string' ? cleanName(b.name) : ''
      if (!name) throw new Error('name missing')
      if (p.groups!.some((x) => x.id !== gid && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`${p.name} has a group named ${name} already`)
      next.name = name
    }
    // null: the fold goes back to automatic (folded while everything in it is done).
    if ('collapsed' in b) {
      if (typeof b.collapsed === 'boolean') next.collapsed = b.collapsed
      else delete next.collapsed
    }
    this.setGroupsOf(new Map([[id, p.groups!.map((x) => (x.id === gid ? next : x))]]))
    await this.changed()
    return next
  }

  /** A group goes; its sessions stay in the project, in no group. */
  async removeGroup(id: string, gid: string): Promise<boolean> {
    const p = this.need(id)
    if (!(p.groups ?? []).some((g) => g.id === gid)) return false
    this.setGroupsOf(new Map([[id, p.groups!.filter((g) => g.id !== gid)]]))
    await this.changed()
    return true
  }

  /** Sessions into a group of a project, or (`group` null) out of every group. Returns the projects that changed. */
  async moveSessions(ids: string[], id: string, group: string | null): Promise<string[]> {
    this.need(id)
    const changes = moveSessions(this.list, ids, id, group)
    if (!changes.size) return []
    this.setGroupsOf(changes)
    await this.changed()
    return [...changes.keys()]
  }

  /** A proposal's groups: existing names fill those groups, the others are made. */
  async applyPlan(id: string, plan: GroupPlan[]): Promise<Project> {
    const p = this.need(id)
    const ids = plan.flatMap((x) => x.sessions)
    const changes = moveSessions(this.list, ids, id, null)
    changes.set(id, applyPlan(changes.get(id) ?? p.groups ?? [], plan, () => groupId(randomUUID)))
    this.setGroupsOf(changes)
    await this.changed()
    return this.find(id)!
  }

  /** Sessions that are gone, or were moved to another project by hand: out of every group. Saves only on a change. */
  async forget(ids: string[]): Promise<void> {
    const changes = new Map<string, TopicGroup[]>()
    for (const p of this.list) if (p.groups) {
      const gs = withoutSessions(p.groups, ids)
      if (gs !== p.groups) changes.set(p.id, gs)
    }
    if (!changes.size) return
    this.setGroupsOf(changes)
    await this.changed()
  }

  /** The last save, at shutdown, if anything changed. */
  close(): void {
    if (this.dirty) this.registry.close()
  }
}

/** What the manager's groups (daemon/manager-groups.mts) need of the store; `told` makes the apps' toast with Undo. */
export function groupHooks(projects: Projects, told: (by: Session, text: string, undo: UndoStep[]) => void): GroupHooks {
  return {
    list: () => projects.all(),
    apply: async (pid, plan) => {
      const before = new Map(projects.all().map((p) => [p.id, structuredClone(p.groups ?? [])]))
      await projects.applyPlan(pid, plan)
      // Only the projects it changed: the Undo puts those back.
      return new Map([...before].filter(([id, g]) => JSON.stringify(g) !== JSON.stringify(projects.find(id)?.groups ?? [])))
    },
    set: async (pid, groups) => void (await projects.setGroups(pid, groups)),
    told
  }
}
