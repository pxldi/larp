import { Hint } from '@/components/ui/tooltip'
import { agentOf, AGENT_NAMES } from '../../../../shared/agent-kind.mts'
import type { AgentSession } from '../../../../shared/board'
import { StatusIcon } from '../components/StatusIcon'
import { COLOR, type Group } from '../lib/status.mts'
import { agentGroup } from './agents.mts'
import { backgroundOf, withBackground, waitsOn, waitsOnText } from '../../../../shared/held.mts'
import { blockedLabel, endedBlocked } from '../../../../shared/blocked.mts'

export { agentGroup, byUrgency } from './agents.mts'

export const AGENT_LABEL: Record<Group, string> = {
  attention: 'needs you',
  waiting: 'your turn',
  held: 'waiting on helpers or agents',
  working: 'working',
  stopped: 'stopped'
}

/** The session's status dot (see StatusIcon), with how many more sessions the ticket has. */
export function AgentBadge({
  session,
  count = 1,
  size = 14,
  onOpen
}: {
  session: AgentSession
  count?: number
  size?: number
  onOpen?: () => void
}) {
  const g = agentGroup(session)
  const c = COLOR[g]
  const held = g === 'held' ? waitsOn(session) : null
  const blocked = g === 'waiting' ? endedBlocked(session) : null
  const label = held ? waitsOnText(held) : withBackground(blocked ? blockedLabel(blocked) : AGENT_LABEL[g], backgroundOf(session))
  return (
    <Hint label={`${AGENT_NAMES[agentOf(session)]} ${label}${count > 1 ? ` (+${count - 1} more)` : ''}${session.worktree?.branch ? ` · ${session.worktree.branch}` : ''}${onOpen ? ' · open in Atlas ADE' : ''}`}>
    <span
      role={onOpen ? 'button' : undefined}
      aria-label={`${AGENT_NAMES[agentOf(session)]} ${label}`}
      onPointerDown={(e) => onOpen && e.stopPropagation()}
      onClick={(e) => {
        if (!onOpen) return
        e.stopPropagation()
        onOpen()
      }}
      className={[
        'relative inline-flex shrink-0 items-center gap-1 rounded-full px-1 py-[1px] text-[10.5px] font-medium',
        onOpen ? 'cursor-pointer hover:bg-[var(--border)]' : ''
      ].join(' ')}
      style={{ color: c }}
    >
      <StatusIcon group={g} size={size} background={backgroundOf(session)} />
      {count > 1 && <span className="tabular-nums">{count}</span>}
    </span>
    </Hint>
  )
}
