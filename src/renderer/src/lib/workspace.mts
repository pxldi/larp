import * as L from './layout.ts'

export interface Workspace {
  layout: L.Node
  focused: string | null
  maximized: string | null
  rail: boolean
  width: number
  archived: boolean
  board: string
}

export const workspaceKey = (project: string): string => project ? `workspace:project:${project}` : 'workspace:all'

export function restoreWorkspace(raw: string | null, fallback: L.Node, width: number, rail: boolean): Workspace {
  let saved: Partial<Workspace> = {}
  try {
    saved = JSON.parse(raw ?? 'null') ?? {}
  } catch {
    // A damaged record only affects this project.
  }
  const layout = L.parseLayout(JSON.stringify(saved.layout) ?? null) ?? fallback
  const pane = (id: unknown): string | null => typeof id === 'string' && L.findPane(layout, id) ? id : null
  return {
    layout,
    focused: pane(saved.focused),
    maximized: pane(saved.maximized),
    rail: typeof saved.rail === 'boolean' ? saved.rail : rail,
    width: Number.isFinite(saved.width) ? saved.width! : width,
    archived: saved.archived === true,
    board: typeof saved.board === 'string' ? saved.board : ''
  }
}

/** A project's one board uses the primary board tab. Ticket tabs belong to the board that opened them. */
export function projectLayout(root: L.Node, sessions: Readonly<Record<string, unknown>>, board: string, previous: string): L.Node {
  return L.prune(root, (id) => {
    if (!L.isTool(id) || L.isOwnedTab(id)) return Object.hasOwn(sessions, L.ownerOf(id))
    if (L.isBoardTab(id)) return !!board && id === L.BOARD
    if (id === L.TICKET || L.isTicketTab(id) || L.isPage(id)) return !!board && board === previous
    return true
  })
}
