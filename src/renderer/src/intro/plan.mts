export type Arrival = 'intro' | 'none'

/** localStorage key: 'pending' while the first-start intro has not been finished, 'done' after. */
export const INTRO_KEY = 'larp.intro'

export interface StartFacts {
  /** LARP_INTRO=1: play the intro whatever happened before. */
  replay: boolean
  /** LARP_DEMO: screenshots and trials start fresh every time, so they skip the intro. */
  demo: boolean
  /** The page reloaded itself (the daemon came back): nothing to greet, show the app at once. */
  reload: boolean
  introState: string | null
  /** The app ran here before the intro existed (it writes `board-added` on its first boot). */
  usedBefore: boolean
}

export function arrival(f: StartFacts): Arrival {
  if (f.replay) return 'intro'
  if (f.reload || f.demo || f.introState === 'done') return 'none'
  if (f.introState === 'pending') return 'intro'
  return f.usedBefore ? 'none' : 'intro'
}
