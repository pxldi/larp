// Movements of whole blobs and of the stage: falling in, landing, settling when interrupted, and the
// flight into the title bar icon.
import type { Blobs } from './blobs'
import type { BlobKind } from './geometry'
import { flight, TIMING } from './plan.mts'
import { anim, ended } from './waapi'


/** Drop a blob from above the window onto its place: stretched while falling, squash on landing,
 * then a rebound of `rebound` icon units. Must start before the first paint, so it starts hidden. */
export async function drop(
  rig: Blobs,
  kind: BlobKind,
  o: {
    delay: number
    dur: number
    rebound: number
    squash?: number
    shut?: boolean
    alive: () => boolean
    /** Asked on landing: false skips the rebound (the app is ready, the blobs fly on at once). */
    linger?: () => boolean
    onLand?: () => void
  }
): Promise<void> {
  const p = rig.part(kind)
  if (!p) return
  for (const a of p.fall.getAnimations()) a.cancel()
  const from = -(p.fall.getBoundingClientRect().bottom + 24)
  const fall = anim(p.fall, [{ transform: `translateY(${from}px)` }, { transform: 'translateY(0px)' }], {
    duration: o.dur,
    delay: o.delay,
    easing: 'cubic-bezier(.55,0,.95,.55)',
    fill: 'both'
  })
  anim(p.squash, [{ transform: 'scale(0.86, 1.16)' }, { transform: 'scale(0.9, 1.12)' }], { duration: o.dur, delay: o.delay, fill: 'both' })
  if (o.shut) for (const e of p.eyes) anim(e, [{ transform: 'scaleY(0.12)' }, { transform: 'scaleY(0.12)' }], { duration: o.dur, delay: o.delay, fill: 'both' })
  // The landing is scheduled with the fall, so a busy main thread cannot hold it back.
  const sq = o.squash ?? 1
  const land = o.delay + o.dur
  anim(
    p.squash,
    [
      { transform: 'scale(0.9, 1.12)' },
      { transform: `scale(${1 + 0.26 * sq}, ${1 - 0.24 * sq})`, offset: 0.18, easing: 'cubic-bezier(.3,0,.3,1)' },
      { transform: `scale(${1 - 0.07 * sq}, ${1 + 0.08 * sq})`, offset: 0.5 },
      { transform: `scale(${1 + 0.03 * sq}, ${1 - 0.03 * sq})`, offset: 0.76 },
      { transform: 'scale(1, 1)' }
    ],
    { duration: 520, delay: land, easing: 'ease-out' }
  )
  if (o.shut) for (const e of p.eyes) anim(e, [{ transform: 'scaleY(0.12)' }, { transform: 'scaleY(1.08)', offset: 0.6 }, { transform: 'scaleY(1)' }], { duration: 260, delay: land + 90, easing: 'ease-out' })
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
        { duration: 240 + o.rebound * 5, delay: 60 }
      )
    )
  } else await new Promise((r) => setTimeout(r, 300))
}

/** Bring every layer of every blob back to rest from wherever it is, without a jump. */
export function settle(rig: Blobs, ms: number): Promise<void> {
  const all: Promise<void>[] = []
  for (const k of ['clay', 'amber', 'blue'] as BlobKind[]) {
    const p = rig.part(k)
    if (!p) continue
    for (const el of [p.fall, p.squash, ...p.eyes]) {
      const now = getComputedStyle(el).transform
      for (const a of el.getAnimations()) a.cancel()
      all.push(ended(anim(el, [{ transform: now === 'none' ? 'none' : now }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'none' })))
    }
  }
  return Promise.all(all).then(() => undefined)
}

/** Fade and grow the tile in behind the blobs. */
export function showTile(rig: Blobs, ms: number, delay = 0): Promise<void> {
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

/** Fade the app icon in over the blobs, or out again. The icon's tile is the blobs' tile, so only the
 * blobs turn into the hat. */
export function crown(rig: Blobs, on: boolean, ms: number): Promise<void> {
  const hat = rig.hat
  if (!hat) return Promise.resolve()
  const from = getComputedStyle(hat).opacity
  for (const a of hat.getAnimations()) a.cancel()
  hat.style.opacity = on ? '1' : '0'
  return ended(anim(hat, [{ opacity: from }, { opacity: on ? 1 : 0 }], { duration: ms, easing: 'ease-in-out', fill: 'none' }))
}

/** The title bar's LARP icon. About and the welcome screen show the same file, so it is found by its mark. */
export function findLogo(): HTMLImageElement | null {
  return document.querySelector<HTMLImageElement>('img[data-logo="titlebar"]')
}

/** Fly the stage onto `logo` (a hop off, an arc up, shrinking to its size). `x` and `y` are the two
 * wrappers around the stage: different easings on each axis make the path curve. */
export async function flyHome(rig: Blobs, x: HTMLElement, y: HTMLElement, logo: Element | null, fromLanding = false): Promise<void> {
  const stage = rig.stage
  if (!stage) return
  const from = stage.getBoundingClientRect()
  const d = TIMING.fly
  if (!logo) {
    await ended(anim(y, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.6)' }], { duration: 260, easing: 'ease-in' }))
    return
  }
  const m = flight(from, logo.getBoundingClientRect())
  const dip = from.height * 0.05
  for (const k of ['clay', 'amber', 'blue'] as BlobKind[]) {
    const p = rig.part(k)
    if (!p) continue
    anim(
      p.squash,
      [
        // Straight from a landing the squash of the impact is the take-off.
        { transform: fromLanding ? 'scale(1.24, 0.78)' : 'scale(1, 1)' },
        { transform: 'scale(1.14, 0.86)', offset: 0.14 },
        { transform: 'scale(0.9, 1.12)', offset: 0.34 },
        { transform: 'scale(1, 1)', offset: 0.7 },
        { transform: 'scale(1, 1)' }
      ],
      { duration: d, delay: k === 'clay' ? 0 : k === 'amber' ? 30 : 55, easing: 'ease-in-out', fill: 'none' }
    )
  }
  const ay = anim(
    y,
    [
      { transform: 'translateY(0px)', easing: 'cubic-bezier(.3,0,.6,1)' },
      { transform: `translateY(${dip}px)`, offset: 0.14, easing: 'cubic-bezier(.2,.1,.1,1)' },
      { transform: `translateY(${m.dy}px)` }
    ],
    { duration: d }
  )
  anim(
    x,
    [
      { transform: 'translateX(0px) scale(1)' },
      { transform: 'translateX(0px) scale(1.03)', offset: 0.14, easing: 'cubic-bezier(.5,0,.15,1)' },
      { transform: `translateX(${m.dx}px) scale(${m.k})` }
    ],
    { duration: d }
  )
  await ended(ay)
}
