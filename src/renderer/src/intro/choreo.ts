// Movements of the whole hat and of the stage: falling in, landing, settling when interrupted, the tile growing
// behind it, and the flight into the title bar icon.
import type { Hat } from './hat'
import { flight, TIMING } from './plan.mts'
import { anim, ended } from './waapi'

/** Drop the hat from above the window onto its place: stretched while falling, squash on landing, then a
 * rebound of `rebound` icon units. Its shadow grows as it comes down. Must start before the first paint, so the
 * caller hides it first. */
export async function drop(
  rig: Hat,
  o: {
    delay: number
    dur: number
    rebound: number
    squash?: number
    shut?: boolean
    alive: () => boolean
    /** Asked on landing: false skips the rebound (the app is ready, the hat flies on at once). */
    linger?: () => boolean
    onLand?: () => void
  }
): Promise<void> {
  const p = rig.parts()
  if (!p) return
  for (const a of p.fall.getAnimations()) a.cancel()
  const from = -(p.fall.getBoundingClientRect().bottom + 24)
  const fall = anim(p.fall, [{ transform: `translateY(${from}px)` }, { transform: 'translateY(0px)' }], {
    duration: o.dur,
    delay: o.delay,
    easing: 'cubic-bezier(.55,0,.95,.55)',
    fill: 'both'
  })
  anim(p.shadow, [{ transform: 'scale(0.2)', opacity: 0 }, { transform: 'scale(1)' }], { duration: o.dur, delay: o.delay, easing: 'cubic-bezier(.55,0,.95,.55)', fill: 'both' })
  anim(p.squash, [{ transform: 'scale(0.86, 1.16)' }, { transform: 'scale(0.9, 1.12)' }], { duration: o.dur, delay: o.delay, fill: 'both' })
  if (o.shut) for (const e of p.eyes) anim(e, [{ transform: 'scaleY(0.12)' }, { transform: 'scaleY(0.12)' }], { duration: o.dur, delay: o.delay, fill: 'both' })
  // The landing is scheduled with the fall, so a busy main thread cannot hold it back.
  const sq = o.squash ?? 1
  const land = o.delay + o.dur
  anim(
    p.squash,
    [
      { transform: 'scale(0.9, 1.12)' },
      { transform: `scale(${1 + 0.22 * sq}, ${1 - 0.22 * sq})`, offset: 0.18, easing: 'cubic-bezier(.3,0,.3,1)' },
      { transform: `scale(${1 - 0.06 * sq}, ${1 + 0.07 * sq})`, offset: 0.5 },
      { transform: `scale(${1 + 0.03 * sq}, ${1 - 0.03 * sq})`, offset: 0.76 },
      { transform: 'scale(1, 1)' }
    ],
    { duration: 520, delay: land, easing: 'ease-out' }
  )
  if (o.shut) for (const e of p.eyes) anim(e, [{ transform: 'scaleY(0.12)' }, { transform: 'scaleY(1.08)', offset: 0.6 }, { transform: 'scaleY(1)' }], { duration: 260, delay: land + 160, easing: 'ease-out' })
  await ended(fall)
  if (!o.alive()) return
  o.onLand?.()
  if (o.linger && !o.linger()) return
  if (o.rebound > 0) {
    const h = o.rebound * rig.unit()
    await ended(
      anim(
        p.fall,
        [
          { transform: 'translateY(0px)', easing: 'cubic-bezier(.2,.7,.4,1)' },
          { transform: `translateY(${-h}px)`, offset: 0.45, easing: 'cubic-bezier(.6,0,.85,.5)' },
          { transform: 'translateY(0px)' }
        ],
        { duration: 240 + o.rebound * 2.5, delay: 60 }
      )
    )
  } else await new Promise((r) => setTimeout(r, 300))
}

/** Hide the hat above the window until its drop takes over. */
export function hide(rig: Hat): void {
  const p = rig.parts()
  if (!p) return
  anim(p.fall, [{ transform: 'translateY(-200vh)' }], { duration: 0 })
  anim(p.shadow, [{ opacity: 0 }], { duration: 0 })
}

/** Bring every layer of the hat back to rest from wherever it is, without a jump. */
export function settle(rig: Hat, ms: number): Promise<void> {
  const p = rig.parts()
  if (!p) return Promise.resolve()
  rig.lookAt(null)
  const all: Promise<void>[] = []
  for (const el of [p.fall, p.tilt, p.breathe, p.squash, p.shadow, ...p.eyes]) {
    const now = getComputedStyle(el).transform
    for (const a of el.getAnimations()) a.cancel()
    all.push(ended(anim(el, [{ transform: now === 'none' ? 'none' : now }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'none' })))
  }
  return Promise.all(all).then(() => undefined)
}

/** Fade and grow the tile in behind the hat: with it the hat is the app icon. */
export function showTile(rig: Hat, ms: number, delay = 0): Promise<void> {
  if (!rig.tile) return Promise.resolve()
  return ended(
    anim(rig.tile, [{ opacity: 0, transform: 'scale(0.78)' }, { opacity: 1, transform: 'scale(1)' }], {
      duration: ms,
      delay,
      easing: 'cubic-bezier(.34,1.4,.64,1)',
      fill: 'both'
    })
  )
}

/** The title bar's LARP icon. About and the welcome screen show the same file, so it is found by its mark. */
export function findLogo(): HTMLImageElement | null {
  return document.querySelector<HTMLImageElement>('img[data-logo="titlebar"]')
}

/**
 * Fly the stage onto `logo`: a crouch, then off to the side and up, shrinking to its size, and a small plop as it
 * sits down. `x` and `y` are the two wrappers around the stage: sideways goes first, so the hat comes up into its
 * place from below and never crosses the wordmark next to it.
 */
export async function flyHome(rig: Hat, x: HTMLElement, y: HTMLElement, logo: Element | null, fromLanding = false): Promise<void> {
  const stage = rig.stage
  const p = rig.parts()
  if (!stage || !p) return
  const from = stage.getBoundingClientRect()
  const d = TIMING.fly
  if (!logo) {
    await ended(anim(y, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.6)' }], { duration: 260, easing: 'ease-in' }))
    return
  }
  const m = flight(from, logo.getBoundingClientRect())
  const dip = from.height * 0.04
  anim(
    p.squash,
    [
      // Straight from a landing the squash of the impact is the take-off.
      { transform: fromLanding ? 'scale(1.2, 0.8)' : 'scale(1, 1)' },
      { transform: 'scale(1.12, 0.88)', offset: 0.14 },
      { transform: 'scale(0.92, 1.1)', offset: 0.34 },
      { transform: 'scale(1, 1)', offset: 0.7 },
      { transform: 'scale(1, 1)' }
    ],
    { duration: d, easing: 'ease-in-out', fill: 'none' }
  )
  const up = { easing: 'cubic-bezier(.45,0,.2,1)', offset: 0.14 }
  const ay = anim(
    y,
    [{ transform: 'translateY(0px)', easing: 'cubic-bezier(.3,0,.6,1)' }, { transform: `translateY(${dip}px)`, ...up }, { transform: `translateY(${m.dy}px)` }],
    { duration: d }
  )
  // The shrinking keeps pace with the climb. It runs on the stage, inside both wrappers, so it does not scale
  // their moves.
  anim(stage, [{ transform: 'scale(1)' }, { transform: 'scale(1.03)', ...up }, { transform: `scale(${m.k})` }], { duration: d })
  anim(
    x,
    [
      { transform: 'translateX(0px)' },
      { transform: 'translateX(0px)', offset: 0.14, easing: 'cubic-bezier(.25,.6,.2,1)' },
      { transform: `translateX(${m.dx}px)` }
    ],
    { duration: d }
  )
  await ended(ay)
  // It sits down in the title bar.
  await ended(
    anim(p.squash, [{ transform: 'scale(1, 1)' }, { transform: 'scale(1.12, 0.86)', offset: 0.35, easing: 'cubic-bezier(.3,.7,.4,1)' }, { transform: 'scale(1, 1)' }], {
      duration: TIMING.plop,
      fill: 'none'
    })
  )
}
