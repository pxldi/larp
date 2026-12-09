// The image viewer's zoom math, apart from React so node --test runs it. Offsets are in screen pixels from
// the middle of the stage; a point given to a zoom is also relative to the middle.

export interface Size {
  w: number
  h: number
}
export interface Pan {
  scale: number
  x: number
  y: number
}

export const MIN_SCALE = 0.05
export const MAX_SCALE = 32
/** Pictures up to this size on their longer side count as pixel art and fit at a whole multiple. */
export const SMALL = 256
/** The +/− buttons and keys step through these, so pixel art lands on whole multiples above 100 %. */
export const STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32]

export const clampScale = (s: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))

/**
 * The scale that shows the whole picture in the box. Large pictures shrink to fit and never grow. Small ones
 * (sprites, icons) grow to the largest whole multiple that fits, so their pixels stay square and visible.
 */
export function fitScale(img: Size, box: Size, pad = 64): number {
  if (img.w <= 0 || img.h <= 0) return 1
  const room = Math.min((box.w - pad) / img.w, (box.h - pad) / img.h)
  if (room <= 0) return MIN_SCALE
  if (Math.max(img.w, img.h) <= SMALL && room >= 2) return Math.min(MAX_SCALE, Math.floor(room))
  return clampScale(Math.min(1, room))
}

/** Zoom to `next` and keep the picture point under `at` where it is. */
export function zoomAround(view: Pan, next: number, at: { x: number; y: number }): Pan {
  const scale = clampScale(next)
  const k = scale / view.scale
  return { scale, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k }
}

/** The next step up (+1) or down (−1) from `scale`. */
export function stepScale(scale: number, dir: 1 | -1): number {
  const eps = 1e-6
  if (dir > 0) return STEPS.find((s) => s > scale + eps) ?? MAX_SCALE
  return [...STEPS].reverse().find((s) => s < scale - eps) ?? MIN_SCALE
}

/**
 * Two-finger pinch: the scale follows the distance between the fingers, and the picture point that was
 * between them at the start stays between them.
 */
export function pinch(
  start: Pan,
  from: { a: { x: number; y: number }; b: { x: number; y: number } },
  to: { a: { x: number; y: number }; b: { x: number; y: number } }
): Pan {
  const dist = (p: typeof from): number => Math.hypot(p.a.x - p.b.x, p.a.y - p.b.y) || 1
  const mid = (p: typeof from) => ({ x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 })
  const scale = clampScale((start.scale * dist(to)) / dist(from))
  const k = scale / start.scale
  const m0 = mid(from)
  const m1 = mid(to)
  return { scale, x: m1.x - (m0.x - start.x) * k, y: m1.y - (m0.y - start.y) * k }
}

/** Double-click: from fit to 100 %, from anything else back to fit. When fit is 100 %, it goes to 2×. */
export function toggleScale(current: number, fit: number): number {
  const atFit = Math.abs(current - fit) < 1e-3
  if (!atFit) return fit
  return Math.abs(fit - 1) < 1e-3 ? 2 : 1
}
