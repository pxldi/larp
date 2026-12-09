// The explorer's state per session: open folders, scroll, the row under the cursor, the filter. Kept apart from
// `side:<id>` because it changes on every scroll, and each `setSide` re-renders the pane, its header icons and
// a popped-out copy.

export interface TreeState {
  open: string[]
  scroll: number
  cursor: string | null
  filter: string
}

const KEY = (id: string): string => `tree:${id}`

export function getTree(id: string): TreeState {
  const base: TreeState = { open: [], scroll: 0, cursor: null, filter: '' }
  try {
    const raw = localStorage.getItem(KEY(id))
    return raw ? { ...base, ...(JSON.parse(raw) as Partial<TreeState>) } : base
  } catch {
    return base
  }
}

export function setTree(id: string, patch: Partial<TreeState>): void {
  try {
    localStorage.setItem(KEY(id), JSON.stringify({ ...getTree(id), ...patch }))
  } catch {
    /* ignore */
  }
}
