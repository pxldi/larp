import { useCallback, useLayoutEffect, useState, type SetStateAction } from 'react'
import type { Session } from '../../../../shared/protocol'
import * as L from './layout'
import { projectLayout, restoreWorkspace, workspaceKey, type Workspace } from './workspace.mts'

function read(project: string, sessions: Record<string, Session>): Workspace {
  const first = project && Object.values(sessions).find((s) => !s.archived && s.running)
  const fallback = project ? L.newPane(first ? first.id : null) : L.load()
  return restoreWorkspace(
    localStorage.getItem(workspaceKey(project)), fallback,
    Number(localStorage.getItem('sidebar-width')) || 254, localStorage.getItem('rail') === '1'
  )
}

function field<K extends keyof Workspace>(key: K, value: SetStateAction<Workspace[K]>) {
  return <T extends Workspace>(old: T): T => {
    const next = typeof value === 'function' ? value(old[key]) : value
    return next === old[key] ? old : { ...old, [key]: next }
  }
}

export function useWorkspace(project: string, sessions: Record<string, Session>, board: string, ready: boolean) {
  const [current, set] = useState(() => ({ ...read(project, sessions), project }))
  // Switch before rendering the new project's panes. Never save the previous tree under the new key.
  if (current.project !== project) set({ ...read(project, sessions), project })
  const { layout, focused, maximized, rail, width, archived } = current
  useLayoutEffect(() => {
    if (!ready || project !== current.project) return
    const next = project
      ? projectLayout(layout, sessions, board, current.board)
      : L.prune(layout, (id) => (L.isTool(id) && !L.isOwnedTab(id)) || Object.hasOwn(sessions, L.ownerOf(id)))
    if (next !== layout || current.board !== board) set({ ...current, layout: next, board })
  }, [current, project, sessions, board, layout, ready])

  useLayoutEffect(() => {
    if (!ready || current.project !== project) return
    try {
      localStorage.setItem(workspaceKey(project), JSON.stringify(current))
      if (!project) {
        L.save(layout)
        localStorage.setItem('rail', rail ? '1' : '0')
        localStorage.setItem('sidebar-width', String(width))
      }
    } catch {
      // Keep the open panes usable when storage is full.
    }
  }, [current, project, ready, layout, rail, width])

  return {
    layout, focused, maximized, rail, width, showArchived: archived,
    setLayout: useCallback((v: SetStateAction<L.Node>) => set(field('layout', v)), []),
    setFocused: useCallback((v: SetStateAction<string | null>) => set(field('focused', v)), []),
    setMaximized: useCallback((v: SetStateAction<string | null>) => set(field('maximized', v)), []),
    setRail: useCallback((v: SetStateAction<boolean>) => set(field('rail', v)), []),
    setWidth: useCallback((v: number) => set(field('width', v)), []),
    setShowArchived: useCallback((v: SetStateAction<boolean>) => set(field('archived', v)), [])
  }
}
