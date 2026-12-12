import { branchName } from '../../../../shared/branch.mts'
import type { Session } from '../../../../shared/protocol'
import { stepOf as taskStep } from '../../../../shared/tasks.mts'
import { backgroundOf, turnOf, waitsOn, withBackground, waitsOnText } from '../../../../shared/held.mts'
import { blockedLabel, endedBlocked } from '../../../../shared/blocked.mts'

import type { Group } from './status.mts'

export { backgroundOf } from '../../../../shared/held.mts'
export { COLOR, type Group } from './status.mts'

export const branchFor = (key: string, title: string | null): string => branchName(key, title)

export const groupOf = (s: Session): Group => turnOf(s)

/**
 * The state in words, with what a held session waits on ("waiting on 2 helpers") and what auto mode blocked in the
 * turn that just ended ("blocked: Destructive or Unwanted Actions").
 */
export function labelOf(s: Session): string {
  const w = groupOf(s) === 'held' ? waitsOn(s) : null
  const b = groupOf(s) === 'waiting' ? endedBlocked(s) : null
  return w ? waitsOnText(w) : withBackground(b ? blockedLabel(b) : LABEL[groupOf(s)], backgroundOf(s))
}

/** The step Claude works on right now, from its task list ("2/5 · Running the tests"). */
export function stepOf(s: Session): { text: string; progress: string } | null {
  const step = s.running ? taskStep(s.tasks) : null
  return step?.text ? { text: step.text, progress: `${step.done}/${step.total}` } : null
}

export const GROUPS: { id: Group; label: string }[] = [
  { id: 'attention', label: 'Needs you' },
  { id: 'waiting', label: 'Your turn' },
  { id: 'held', label: 'Waiting on helpers or agents' },
  { id: 'working', label: 'Working' },
  { id: 'stopped', label: 'Stopped' }
]

export const LABEL: Record<Group, string> = {
  attention: 'needs you',
  waiting: 'your turn',
  held: 'waiting on helpers or agents',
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
