// The order of the session list. "Latest activity" puts on top the session I last wrote to or that last finished
// a turn: a row moves at most once a round. Other status changes (work starting, tool calls, permission prompts,
// helper notes) do not move it.
import type { Session, TranscriptItem } from './protocol.ts'
import { isHelperNote } from './subsessions.mts'

export type SessionSort = 'latest' | 'new' | 'status'

/** A message I wrote: typed, sent from the app or queued while Claude worked. Not a helper's note to its lead, not a background task's notification. */
export function isOwnMessage(it: TranscriptItem): boolean {
  if (it.k !== 'user') return false
  const t = it.text.trimStart()
  return !t.startsWith('<task-notification>') && !isHelperNote(t)
}

/** What moves a row: a message I wrote, or the end of a turn. */
export const isActivity = (it: TranscriptItem): boolean => it.k === 'turn' || isOwnMessage(it)

/** The time of the newest activity in `items`, or `prev` when it is newer or there is none. */
export function latestActivity(items: TranscriptItem[], prev: string | null | undefined): string | null {
  let best = prev ?? null
  for (const it of items) if (isActivity(it) && (best == null || Date.parse(it.at) > Date.parse(best))) best = it.at
  return best
}

type Sortable = Pick<Session, 'createdAt' | 'statusAt' | 'activeAt'>
const t = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0)

/** Newest first by the latest activity (a session without one by when it was made), or by creation, or by state. */
export function compareSessions<S extends Sortable>(by: SessionSort, rank: (s: S) => number): (a: S, b: S) => number {
  if (by === 'new') return (a, b) => t(b.createdAt) - t(a.createdAt)
  if (by === 'status') return (a, b) => rank(a) - rank(b) || t(b.statusAt ?? b.createdAt) - t(a.statusAt ?? a.createdAt)
  return (a, b) => t(b.activeAt ?? b.createdAt) - t(a.activeAt ?? a.createdAt) || t(b.createdAt) - t(a.createdAt)
}

/**
 * The list while the pointer is over it: the order it had when the pointer came in (`held`), so a row does not move
 * under the cursor. A session that is new since then goes on top in the live order; a removed one drops out.
 */
export function holdOrder<S extends { id: string }>(sorted: S[], held: readonly string[] | null): S[] {
  if (!held) return sorted
  const at = new Map(held.map((id, i) => [id, i]))
  const fresh = sorted.filter((s) => !at.has(s.id))
  const kept = sorted.filter((s) => at.has(s.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!)
  return [...fresh, ...kept]
}
