// A session that archives itself (the wusel MCP tool archive_self). The call comes in the middle of a turn, so
// wusel only marks the session then. Once the turn has ended (status `waiting`) and a short grace has passed, the
// daemon archives it the way the app's Archive does. Whatever the user sends before then calls it off.
//
// A daemon restart calls it off too: the restart cut the turn short, and a resumed session is marked waiting
// without a turn having ended, so a mark kept across it would fire at the end of a turn nobody asked about.
import type { Status } from './protocol.ts'

/** The mark: when the session asked, and when its turn ended since (null while the turn runs). */
export type PendingArchive = { at: string; turnEnded: string | null }

export type ArchiveEvent =
  /** The session's status changed. */
  | { k: 'status'; status: Status; at: string }
  /** The user sent something: a message, an answer, an interrupt. */
  | { k: 'user' }
  /** The process ended, was stopped or restarted, the daemon restarted, or the user archived it by hand. */
  | { k: 'gone' }

/** The next mark after an event; null: no archive is pending. */
export function stepArchive(p: PendingArchive | null, e: ArchiveEvent): PendingArchive | null {
  if (!p) return null
  if (e.k === 'user' || e.k === 'gone') return null
  // Working again without word from the user (a note typed into a lead, agy's status flapping): the turn goes on,
  // and the mark waits for its end.
  return { at: p.at, turnEnded: e.status === 'waiting' ? (p.turnEnded ?? e.at) : null }
}

/**
 * Archive now, a grace after the turn ended at `endedAt`: the mark still holds, no turn began since, and the
 * session still sits at its prompt.
 */
export function archiveDue(p: PendingArchive | null | undefined, status: Status, endedAt: string): boolean {
  return !!p && p.turnEnded === endedAt && status === 'waiting'
}

/**
 * Terminal input that sends something: Enter (a message from the composer, an answer to a prompt) or an interrupt
 * (Esc, Ctrl+C). Other input (typing without sending, focus reports, terminal replies) leaves the mark alone.
 */
export const sends = (d: string): boolean => d.includes('\r') || d === '\x1b' || d === '\x03'

/** The chat's last line for a session that archived itself. */
export const SELF_ARCHIVED_LINE = "Archived at the session's request"
