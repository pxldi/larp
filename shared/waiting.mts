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
  // Claude Code 2.1.340 writes an agent's <task-notification> after the end of the turn its report started, so a
  // notification at the very end does not start a turn here (one that does start a turn makes the session busy).
  let end = items.length
  while (end > 0) {
    const it = items[end - 1]
    if (it.k === 'user' && it.text.trimStart().startsWith('<task-notification>')) end--
    else if (it.k === 'agent' || it.k === 'usage' || it.k === 'cost' || it.k === 'remote' || it.k === 'recap') end--
    else break
  }
  if (!endedTurn(items.slice(0, end))) return 0
  const finished = new Map<string, boolean>()
  for (const it of items) if (it.k === 'agent') finished.set(it.toolUseId, it.finished)
  return background(items, now).filter((b) => isAgent(b.tool.tool) && !finished.get(b.tool.id)).length
}
