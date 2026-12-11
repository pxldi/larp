// The project list in the app (shared/projects.mts): what the daemon sent last, with changes made here shown at
// once and then sent to the daemon, whose `projects` event brings every window the list as it is then.
// Outside React state, so the sidebar, the session menus and the settings (which live outside the providers) share it.
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../shared/protocol'
import { type Project, type ProjectPatch, sortProjects, type TopicGroup } from '../../../../shared/projects.mts'
import { getPref, setPref } from './prefs'

let list: Project[] = []
const subs = new Set<() => void>()

export function setProjects(next: Project[]): void {
  list = sortProjects(next)
  for (const f of subs) f()
  // A focused project that is gone: back to all of them.
  const f = getPref('projects.focus')
  if (f && !list.some((p) => p.id === f)) setPref('projects.focus', '')
}

export const getProjects = (): Project[] => list

/** The sessions the sidebar shows, as of its last render: Settings suggests projects from them. */
let sessionsNow: readonly Session[] = []
export const noteSessions = (l: readonly Session[]): void => void (sessionsNow = l)
export const getSessions = (): readonly Session[] => sessionsNow

export function useProjects(): Project[] {
  return useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => list
  )
}

let following = false
/** Listen for the daemon's list, once per window, and say what a session changed (MCP tools), with an undo. */
export function followProjects(): void {
  if (following) return
  following = true
  window.larp.onProjects(setProjects)
  window.larp.onProjectChange((c) =>
    toast(`${c.byName} ${c.text}`, {
      duration: 8000,
      action: c.undo.length ? { label: 'Undo', onClick: () => void window.larp.undoProjectChange(c.undo).catch(failed('Not undone')) } : undefined
    })
  )
}

const failed = (what: string) => (e: Error): void => {
  toast.error(what, { description: e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '') })
  // What the daemon has is what counts.
  void window.larp.projects().then(setProjects, () => {})
}

export async function addProject(p: Parameters<typeof window.larp.addProject>[0]): Promise<Project | null> {
  try {
    const made = await window.larp.addProject(p)
    if (!list.some((x) => x.id === made.id)) setProjects([...list, made])
    return made
  } catch (e) {
    failed('Project not added')(e as Error)
    return null
  }
}

/** Shown at once, then saved. */
export function patchProject(id: string, patch: ProjectPatch): void {
  setProjects(list.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  void window.larp.updateProject(id, patch).catch(failed('Project not changed'))
}

/** One place up (-1) or down (1). */
export function moveProject(id: string, by: -1 | 1): void {
  const ids = list.map((p) => p.id)
  const i = ids.indexOf(id)
  const j = i + by
  if (i < 0 || j < 0 || j >= ids.length) return
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  setProjects(ids.map((x, n) => ({ ...list.find((p) => p.id === x)!, order: n })))
  void window.larp.orderProjects(ids).catch(failed('Projects not moved'))
}

export function removeProject(id: string): void {
  setProjects(list.filter((p) => p.id !== id))
  void window.larp.removeProject(id).catch(failed('Project not deleted'))
}

/** Put a session in a project by hand: an id, null for none, 'auto' for its folders' one. */
export function setSessionProject(sessionId: string, project: string | null): void {
  void window.larp.setProject(sessionId, project).catch(failed('Session not moved'))
}

// ---- Topic groups (shared/groups.mts)

const groupsPath = (pid: string, gid?: string): string => `/projects/${encodeURIComponent(pid)}/groups${gid ? `/${encodeURIComponent(gid)}` : ''}`
const groupsOf = (pid: string): TopicGroup[] => list.find((p) => p.id === pid)?.groups ?? []
const withGroups = (pid: string, groups: TopicGroup[]): void => setProjects(list.map((p) => (p.id === pid ? { ...p, groups } : p)))

export async function addGroup(pid: string, name: string, sessions?: string[]): Promise<TopicGroup | null> {
  try {
    return (await window.larp.groupCall('POST', groupsPath(pid), { name, ...(sessions?.length ? { sessions } : {}) })) as TopicGroup
  } catch (e) {
    failed('Group not made')(e as Error)
    return null
  }
}

/** Shown at once, then saved. `collapsed: null` gives the fold back to the group (folded while all is done). */
export function patchGroup(pid: string, gid: string, patch: { name?: string; collapsed?: boolean | null }): void {
  withGroups(
    pid,
    groupsOf(pid).map((g) => {
      if (g.id !== gid) return g
      const next = { ...g, ...(patch.name ? { name: patch.name } : {}) }
      if ('collapsed' in patch) {
        if (typeof patch.collapsed === 'boolean') next.collapsed = patch.collapsed
        else delete next.collapsed
      }
      return next
    })
  )
  void window.larp.groupCall('PATCH', groupsPath(pid, gid), patch).catch(failed('Group not changed'))
}

/** The groups as they were before a change made here, for its Undo. */
function undoTo(pid: string, before: TopicGroup[]): () => void {
  return () => void window.larp.groupCall('PUT', groupsPath(pid), { groups: before }).catch(failed('Not undone'))
}

/** A group goes, its sessions stay in the project. A toast offers it back. */
export function removeGroup(pid: string, gid: string): void {
  const before = groupsOf(pid)
  const g = before.find((x) => x.id === gid)
  if (!g) return
  withGroups(
    pid,
    before.filter((x) => x.id !== gid)
  )
  void window.larp.groupCall('DELETE', groupsPath(pid, gid)).then(
    () => toast(`Group ${g.name} deleted`, { description: 'Its sessions stay in the project.', duration: 6000, action: { label: 'Undo', onClick: undoTo(pid, before) } }),
    failed('Group not deleted')
  )
}

/** Sessions into a group of a project (or out of their group: `gid` null). Into another project's group moves them there too. */
export function moveToGroup(ids: string[], pid: string, gid: string | null): void {
  void window.larp.groupCall('POST', `/projects/${encodeURIComponent(pid)}/move`, { sessions: ids, group: gid }).catch(failed('Session not moved'))
}
