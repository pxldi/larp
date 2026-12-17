import { arrival, type Arrival as Mode, INTRO_KEY } from './plan.mts'

/** Decided once, before App runs its first boot (which writes `board-added`). */
const MODE: Mode = (() => {
  const q = new URLSearchParams(location.search)
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  let introState: string | null = null
  let usedBefore = false
  try {
    introState = localStorage.getItem(INTRO_KEY)
    usedBefore = localStorage.getItem('board-added') != null
  } catch {
    /* storage off: no intro */
    return 'none'
  }
  const mode = arrival({ replay: q.get('intro') === '1', demo: q.get('demo') === '1', reload: nav?.type === 'reload', introState, usedBefore })
  try {
    // Pending until the intro is finished, so quitting halfway brings it back next time.
    if (mode === 'intro' && introState == null) localStorage.setItem(INTRO_KEY, 'pending')
    if (mode === 'none' && introState == null && usedBefore) localStorage.setItem(INTRO_KEY, 'done')
  } catch {
    /* ignore */
  }
  return mode
})()

/** This start plays the first-start intro, which shows the setup steps itself. */
export const firstStart = MODE === 'intro'
