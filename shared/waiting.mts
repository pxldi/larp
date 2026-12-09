// Claude's turn is over, but Claude Code still waits for a background agent: its turn record
// (turn_duration, with `pendingBackgroundAgentCount`) comes while the agent works on, and the agent's report
// starts the next turn. Pure, so the record shapes can be tested without a renderer.
import { background } from './background.mts'
import { endedTurn } from './chat.mts'
import type { TranscriptItem } from './protocol.ts'

const isAgent = (tool: string): boolean => tool === 'Agent' || tool === 'Task'

/**
 * How many background agents Claude Code waits for after the turn ended; 0 while a turn runs. An agent whose
 * own transcript says it finished does not count: its report can reach Claude mid-turn as a queued message,
 * which the transcript does not show as a notification.
 */
export function waitingAgents(items: TranscriptItem[], now = Date.now()): number {
  if (!endedTurn(items)) return 0
  const finished = new Map<string, boolean>()
  for (const it of items) if (it.k === 'agent') finished.set(it.toolUseId, it.finished)
  return background(items, now).filter((b) => isAgent(b.tool.tool) && !finished.get(b.tool.id)).length
}
