import { createContext, useContext } from 'react'
import type { Column, TrackerInfo } from '../../../../shared/board'

/** Actions any card can trigger (context menu, command palette) without prop drilling. */
export interface BoardActions {
  /** The board's tracker (name, capabilities), stable while its store renders. */
  tracker: TrackerInfo
  columns: Column[]
  select: (key: string) => void
  move: (key: string, columnIndex: number) => void
  openInJira: (key: string) => void
  copyKey: (key: string) => void
  /** Put the card away (trackers with capabilities.archive). */
  archive: (key: string) => void
}

export const BoardContext = createContext<BoardActions | null>(null)

/** Jira's own icons, URL -> data: URI. */
export const IconContext = createContext<Record<string, string>>({})

export function useBoard(): BoardActions {
  const ctx = useContext(BoardContext)
  if (!ctx) throw new Error('BoardContext missing')
  return ctx
}
