// The pinned web apps on the renderer's side: the list main keeps (null until it answered), saving it, and the
// unread badges read from each app page's title. The pages themselves are main's (src/main/pages.ts).
import { useEffect, useSyncExternalStore } from 'react'
import { appBadge, appPageId, type WebApp } from '../../../../shared/webapps.mts'
import { usePageStates } from './browser'
import { chosen, useNavOn } from './nav.mts'
import { appNavId } from './webapp-nav.mts'
import { usePref } from './prefs'

let apps: WebApp[] | null = null
const subs = new Set<() => void>()
const set = (list: WebApp[]): void => {
  apps = list
  for (const f of subs) f()
}

let started = false
function start(): void {
  if (started || !window.webapps) return
  started = true
  void window.webapps.list().then(set, () => set([]))
  window.webapps.onChanged(set)
}

/** The web apps, presets first; null until main answered. */
export function useWebApps(): WebApp[] | null {
  start()
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => apps
  )
}

/** Store the list; main answers with what it kept, and every view follows. */
export async function saveApps(list: WebApp[]): Promise<WebApp[]> {
  const kept = await window.webapps.save(list)
  set(kept)
  return kept
}

/** The unread count of each app, by app id, from its page's title; all 0 while the pref is off. */
export function useAppBadges(): (id: string) => number {
  const state = usePageStates()
  const on = usePref('sidebar.appBadges')
  return (id) => appBadge(state(appPageId(id))?.title, on)
}

const surface = (): string => getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#ffffff'

/**
 * Apps in the sidebar load when the app starts while badges are on, so their count is there before their tab
 * was opened, and again after an app changed (main closed its page). A page main already has only sends its state again.
 */
export function useWarmApps(): void {
  const list = useWebApps()
  const on = usePref('sidebar.appBadges')
  useNavOn()
  // The apps whose entry is on, as one string, so the effect runs when that changes and not on every render.
  const shown = (list ?? []).filter((a) => chosen(appNavId(a.id)) === true).map((a) => a.id).join(' ')
  useEffect(() => {
    if (on) for (const id of shown.split(' ').filter(Boolean)) window.webapps.warm(id, surface())
  }, [shown, on, list])
}
