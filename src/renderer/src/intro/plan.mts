// What the hat does on this start, and where it flies to. Kept free of React and the DOM so the
// tests can run it under node.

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

// Only the first start plays the hat. Every later start opens straight into the app: the user found the
// animation on each start in the way.
export function arrival(f: StartFacts): Arrival {
  if (f.replay) return 'intro'
  if (f.reload || f.demo || f.introState === 'done') return 'none'
  if (f.introState === 'pending') return 'intro'
  return f.usedBefore ? 'none' : 'intro'
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** The move that puts a stage of rect `from` exactly onto `to`: translate centre to centre, then scale. */
export function flight(from: Rect, to: Rect): { dx: number; dy: number; k: number } {
  return {
    dx: to.x + to.width / 2 - (from.x + from.width / 2),
    dy: to.y + to.height / 2 - (from.y + from.height / 2),
    k: to.width / from.width
  }
}

/** Offset of the eyes towards a point: full reach at `reach` px away and beyond, less when closer. */
export function gaze(eye: { x: number; y: number }, at: { x: number; y: number }, max: number, reach = 220): { x: number; y: number } {
  const dx = at.x - eye.x
  const dy = at.y - eye.y
  const d = Math.hypot(dx, dy)
  if (d < 1) return { x: 0, y: 0 }
  const m = (max * Math.min(1, d / reach)) / d
  return { x: dx * m, y: dy * m }
}

/** Start timings measured on 2026-12-08 under xvfb with demo data and an empty daemon: first paint
 * 70-620 ms after navigation, App booted and the board shown 250-850 ms. So the hat usually lands
 * just as the app is ready and flies on at once; the idle loop only shows on slow starts. */
export const TIMING = {
  /** Fall time of the hat on the loading screen. */
  drop: 380,
  /** Flight from the stage to the title bar icon. */
  fly: 540,
  /** The hat sitting down in the title bar before the real icon takes over. */
  plop: 160,
  /** Glow behind the intro coming up, from the window's first frame until the hat has greeted you. */
  glow: 2200,
  /** An idling hat easing back to rest before it takes off. */
  settle: 120,
  /** Backdrop fade, over the take-off and the whole flight: the app is fully in as the hat lands. */
  revealEase: 'cubic-bezier(0.45, 0, 0.25, 1)',
  /** No #root changes for this long means the app has settled. */
  quiet: 100,
  /** Leave after this long even if the app never settles. */
  cap: 3000
} as const
