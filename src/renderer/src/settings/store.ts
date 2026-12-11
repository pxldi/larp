// Whether the settings show, and at which section. Anything can open them at a section ("Add a board" opens
// Boards), the same way the setup store does for the onboarding.
import { useSyncExternalStore } from 'react'

/** The look-and-feel sections first (general … web apps … keyboard shortcuts), then the setup ones (agents … sessions), then about. */
export type SectionId =
  | 'general'
  | 'sidebar'
  | 'chat'
  | 'board'
  | 'notifications'
  | 'webapps'
  | 'keys'
  | 'agents'
  | 'orchestrator'
  | 'manager'
  | 'accounts'
  | 'projects'
  | 'boards'
  | 'sessions'
  | 'forge'
  | 'vault'
  | 'about'

let shown: SectionId | null = null
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

/** Open the settings at `section` (General when none is given). */
export const openSettings = (section: SectionId = 'general'): void => {
  shown = section
  emit()
}
export const closeSettings = (): void => {
  shown = null
  emit()
}

export function useSettingsOpen(): SectionId | null {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => shown
  )
}

/** localStorage: the done-column mode of boards that have none of their own (show, fade or collapse). */
export const DONE_DEFAULT = 'done-default'
/** Sent when DONE_DEFAULT changes, so open boards follow it. */
export const DONE_DEFAULT_EVENT = 'larp:done-default'
