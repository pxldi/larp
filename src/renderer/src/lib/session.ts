import { branchName } from '../../../../shared/branch.mts'
import type { Session } from '../../../../shared/protocol'
import { stepOf as taskStep } from '../../../../shared/tasks.mts'

import type { Group } from './status.mts'

export { COLOR, type Group } from './status.mts'

export const branchFor = (key: string, title: string | null): string => branchName(key, title)

export function groupOf(s: Session): Group {
  if (!s.running) return 'stopped'
  // A prompt on screen counts too: a hook can write "working" after the one that said it needs me.
  if (s.status === 'attention' || s.ask) return 'attention'
  // A helper stopped at a gate waits for a go, which the user may give on its gate card.
  if (s.asking?.gate && s.asking.answer == null) return 'attention'
  if (s.status === 'working') return 'working'
  return 'waiting'
}

/** The step Claude works on right now, from its task list ("2/5 · Running the tests"). */
export function stepOf(s: Session): { text: string; progress: string } | null {
  const step = s.running ? taskStep(s.tasks) : null
  return step?.text ? { text: step.text, progress: `${step.done}/${step.total}` } : null
}

export const GROUPS: { id: Group; label: string }[] = [
  { id: 'attention', label: 'Needs you' },
  { id: 'waiting', label: 'Your turn' },
  { id: 'working', label: 'Working' },
  { id: 'stopped', label: 'Stopped' }
]

export const LABEL: Record<Group, string> = {
  attention: 'needs you',
  waiting: 'your turn',
  working: 'working',
  stopped: 'stopped'
}

export const home = (p: string): string => p.replace(/^\/home\/[^/]+/, '~')
export const base = (p: string): string => p.split('/').filter(Boolean).pop() ?? p

const rel = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'narrow' })
export function ago(iso: string | null): string {
  if (!iso) return ''
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 45) return 'now'
  if (s < 3600) return rel.format(-Math.round(s / 60), 'minute')
  if (s < 86_400) return rel.format(-Math.round(s / 3600), 'hour')
  return rel.format(-Math.round(s / 86_400), 'day')
}
