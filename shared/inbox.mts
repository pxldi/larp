import type { Session } from './protocol.ts'

export interface InboxItem {
  id: string
  name: string
  title: string
  detail: string | null
  from: string | null
  /** Since when it waits (the session's status time). */
  at: string | null
  /** When Claude Code refuses it itself if nobody answers (epoch ms). */
  blocks: number | null
}

/** Oldest first: what waits longest comes first. */
export function inboxOf(sessions: Session[]): InboxItem[] {
  return sessions
    .filter((s) => s.running && !s.archived && s.ask)
    .map((s) => ({
      id: s.id,
      name: s.key ?? s.name,
      title: s.ask!.title || 'Waiting for you',
      detail: s.ask!.question ?? s.ask!.detail ?? null,
      from: s.ask!.from ?? null,
      at: s.statusAt ?? null,
      blocks: s.ask!.blocks?.at ?? null
    }))
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
}
