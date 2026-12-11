// The project list (shared/projects.mts), kept in <config dir>/projects.json the way sessions.json is kept:
// whole file to a temporary one and renamed, a broken file moved aside. Every change goes out to the apps as one
// `projects` event with the whole list.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { cleanName, isColor, nextColor, normFolder, parseProjects, type Project, type ProjectPatch, sortProjects } from '../shared/projects.mts'
import { Registry } from './registry.mts'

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
      order: this.list.length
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

  /** The last save, at shutdown, if anything changed. */
  close(): void {
    if (this.dirty) this.registry.close()
  }
}
