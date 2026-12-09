// What others did on a board's tickets since I last looked: the dot on a card and the count next to the board in
// the sidebar and on its tab. Both come from the functions here, so they cannot disagree. Kept free of React so
// the tests can load it. Which events count as "someone else" is decided in main (the trackers' `activity`).
import type { Activity } from '../../../../shared/board.ts'

/** Unread events per ticket key, as one board's store keeps them (localStorage `unread:<tracker>`). */
export type Unread = Record<string, Activity[]>

/** New events from main, the last 20 per ticket. */
export function addActivity(u: Unread, events: Activity[]): Unread {
  const n = { ...u }
  for (const e of events) n[e.key] = [...(n[e.key] ?? []), e].slice(-20)
  return n
}

/** I looked at a ticket: its events are read. Returns `u` itself when there was nothing to read. */
export function readTicket(u: Unread, key: string): Unread {
  if (!u[key]) return u
  const { [key]: _, ...rest } = u
  return rest
}

/** The cards that show the dot. A sub-task has no card, so its events mark its parent's card. */
export function unreadCards(u: Unread, parentOf: (key: string) => string | undefined): Record<string, boolean> {
  const m: Record<string, boolean> = {}
  for (const k of Object.keys(u)) m[parentOf(k) ?? k] = true
  return m
}

/**
 * How many cards on the board show the dot. Only the cards the board shows: the columns as the backlog switch
 * filters them, without the done columns folded into a strip (their cards are not drawn).
 */
export function unreadCount(cols: Record<string, string[]>, folds: Record<string, string>, cards: Record<string, boolean>): number {
  let n = 0
  for (const [id, keys] of Object.entries(cols)) if (folds[id] !== 'closed') for (const k of keys) if (cards[k]) n++
  return n
}

/** The number on a board's sidebar entry and tab: none while Settings → Sidebar → Board badges is off. */
export const boardBadge = (count: number, on: boolean): number => (on ? count : 0)
