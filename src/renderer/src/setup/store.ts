// Whether the setup shows outside the first-start intro (palette, header, the empty board), and at which step.
// localStorage `wusel.setup` is 'done' once the person finished or skipped it, so it opens by itself only once.
import { useSyncExternalStore } from 'react'

export type StepId = 'agents' | 'accounts' | 'projects' | 'boards' | 'sessions' | 'sidebar' | 'done'

export const STEPS: { id: StepId; label: string }[] = [
  { id: 'agents', label: 'Agents' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'projects', label: 'Projects' },
  { id: 'boards', label: 'Boards' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'done', label: 'Done' }
]

export const SETUP_KEY = 'wusel.setup'

let shown: StepId | null = null
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

/** Open the setup, at the first step or at `step`. */
export const openSetup = (step: StepId = 'agents'): void => {
  shown = step
  emit()
}
export const closeSetup = (): void => {
  shown = null
  emit()
}

export function useSetupOpen(): StepId | null {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => shown
  )
}

export function markSetupDone(): void {
  try {
    localStorage.setItem(SETUP_KEY, 'done')
  } catch {
    /* storage off */
  }
}

export function setupDone(): boolean {
  try {
    return localStorage.getItem(SETUP_KEY) === 'done'
  } catch {
    return true
  }
}
