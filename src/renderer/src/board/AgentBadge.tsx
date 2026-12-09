import { Hint } from '@/components/ui/tooltip'
import { agentOf, AGENT_NAMES } from '../../../../shared/agent-kind.mts'
import type { AgentSession } from '../../../../shared/board'
import { StatusIcon } from '../components/StatusIcon'
import { COLOR, type Group } from '../lib/status.mts'

export function agentGroup(s: AgentSession): Group {
  if (!s.running) return 'stopped'
  if (s.status === 'attention') return 'attention'
  if (s.status === 'working') return 'working'
  return 'waiting'
}

export const AGENT_LABEL: Record<Group, string> = {
  attention: 'needs you',
  waiting: 'your turn',
  working: 'working',
  stopped: 'stopped'
}

const RANK: Record<Group, number> = { attention: 0, waiting: 1, working: 2, stopped: 3 }

/** The most urgent session first. */
export function byUrgency(a: AgentSession, b: AgentSession): number {
  return RANK[agentGroup(a)] - RANK[agentGroup(b)]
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
  return (
    <Hint label={`${AGENT_NAMES[agentOf(session)]} ${AGENT_LABEL[g]}${count > 1 ? ` (+${count - 1} more)` : ''}${session.worktree?.branch ? ` · ${session.worktree.branch}` : ''}${onOpen ? ' · open in wusel' : ''}`}>
    <span
      role={onOpen ? 'button' : undefined}
      aria-label={`${AGENT_NAMES[agentOf(session)]} ${AGENT_LABEL[g]}`}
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
      <StatusIcon group={g} size={size} />
      {count > 1 && <span className="tabular-nums">{count}</span>}
    </span>
    </Hint>
  )
}
