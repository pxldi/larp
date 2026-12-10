// The order of the session list. "Latest message" puts the session I last wrote to on top: a status change
// (working, waiting) does not move a row, so the list holds still while sessions work.
import type { Session, TranscriptItem } from './protocol.ts'
import { isHelperNote } from './subsessions.mts'

export type SessionSort = 'latest' | 'new' | 'status'

/** A message I wrote: typed, sent from the app or queued while Claude worked. Not a helper's note to its lead, not a background task's notification. */
export function isOwnMessage(it: TranscriptItem): boolean {
  if (it.k !== 'user') return false
  const t = it.text.trimStart()
  return !t.startsWith('<task-notification>') && !isHelperNote(t)
}

/** The time of the newest own message in `items`, or `prev` when it is newer or there is none. */
export function latestOwnMessage(items: TranscriptItem[], prev: string | null | undefined): string | null {
  let best = prev ?? null
  for (const it of items)
    if (isOwnMessage(it) && (best == null || Date.parse(it.at) > Date.parse(best))) best = it.at
  return best
}

type Sortable = Pick<Session, 'createdAt' | 'statusAt' | 'messagedAt'>
const t = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0)

/** Newest first by my last message (a session without one by when it was made), or by creation, or by state. */
export function compareSessions<S extends Sortable>(by: SessionSort, rank: (s: S) => number): (a: S, b: S) => number {
  if (by === 'new') return (a, b) => t(b.createdAt) - t(a.createdAt)
  if (by === 'status') return (a, b) => rank(a) - rank(b) || t(b.statusAt ?? b.createdAt) - t(a.statusAt ?? a.createdAt)
  return (a, b) => t(b.messagedAt ?? b.createdAt) - t(a.messagedAt ?? a.createdAt) || t(b.createdAt) - t(a.createdAt)
}
