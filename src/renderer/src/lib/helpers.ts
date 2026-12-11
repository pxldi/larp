// The sessions as App holds them, for parts that sit below memoised rows (a helper's card in its lead's chat) and
// must follow one session without the whole list re-rendering them. App publishes; a card reads one id.
import { useSyncExternalStore } from 'react'
import type { Session } from '../../../../shared/protocol'

let all: Record<string, Session> = {}
const listeners = new Set<() => void>()

export function publishSessions(next: Record<string, Session>): void {
  if (next === all) return
  all = next
  for (const l of listeners) l()
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** One session, live; re-renders only when that session changes (the daemon sends a new object per change). */
export function useSession(id: string | null): Session | undefined {
  return useSyncExternalStore(subscribe, () => (id ? all[id] : undefined))
}

/** One session as last published, outside render hooks (a card that lists names once). */
export const sessionNow = (id: string): Session | undefined => all[id]

/** Whether a session is the manager: a chat reads this alone, so other changes to the session do not re-render it. */
export function useIsManager(id: string | null): boolean {
  return useSyncExternalStore(subscribe, () => (id ? all[id]?.manager === true : false))
}
