// Which sessions belong to which ticket, for the board's cards and the ticket view. Kept free of React so the
// tests can load it.
import type { Session as AgentSession } from '../../../../shared/protocol.ts'
import type { Group } from '../lib/status.mts'
import { waitsOn } from '../../../../shared/held.mts'

export function agentGroup(s: AgentSession): Group {
  if (!s.running) return 'stopped'
  if (s.status === 'attention') return 'attention'
  if (s.status === 'working') return 'working'
  return waitsOn(s) ? 'held' : 'waiting'
}

const RANK: Record<Group, number> = { attention: 0, waiting: 1, held: 2, working: 3, stopped: 4 }

/** The most urgent session first. */
export function byUrgency(a: AgentSession, b: AgentSession): number {
  return RANK[agentGroup(a)] - RANK[agentGroup(b)]
}

/** Sessions per ticket key, most urgent first. Archived sessions are put away, so no ticket shows them. */
export function agentsByTicket(sessions: Iterable<AgentSession>): Record<string, AgentSession[]> {
  const m: Record<string, AgentSession[]> = {}
  for (const s of sessions) if (s.key && !s.archived) (m[s.key] ??= []).push(s)
  for (const list of Object.values(m)) list.sort(byUrgency)
  return m
}

/** The sessions per card: a sub-task's sessions also show on its parent's card. */
export function agentsOnCards(
  byKey: Record<string, AgentSession[]>,
  parentOf: (key: string) => string | null | undefined
): Record<string, AgentSession[]> {
  const m: Record<string, AgentSession[]> = {}
  for (const [k, list] of Object.entries(byKey)) {
    const card = parentOf(k) ?? k
    m[card] = [...(m[card] ?? []), ...list].sort(byUrgency)
  }
  return m
}
