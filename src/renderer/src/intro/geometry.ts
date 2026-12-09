// The three blobs from the old wusel icon, in a 512-unit space. They sit on the same tile as the LARP
// icon (build/larp.svg), so the stage can fade into the icon before it flies into the title bar.

export type BlobKind = 'clay' | 'amber' | 'blue'

export interface Ellipse {
  cx: number
  cy: number
  rx: number
  ry: number
}

export interface BlobShape {
  color: string
  body: Ellipse
  /** The icon's own rotation of the blob, and the point it turns around. */
  tilt: { deg: number; x: number; y: number }
  eyes: [Ellipse, Ellipse]
  glints: [Ellipse, Ellipse]
  /** How far the eyes may move when the blob looks somewhere, in icon units. */
  look: number
  smile?: { d: string; width: number }
}

const circle = (cx: number, cy: number, r: number): Ellipse => ({ cx, cy, rx: r, ry: r })

export const ICON = 512
export const INK = '#1b1c20'

export const BLOBS: Record<BlobKind, BlobShape> = {
  clay: {
    color: '#e08a65',
    body: { cx: 214, cy: 286, rx: 92, ry: 84 },
    tilt: { deg: -8, x: 214, y: 282 },
    eyes: [
      { cx: 190, cy: 270, rx: 13, ry: 16 },
      { cx: 236, cy: 270, rx: 13, ry: 16 }
    ],
    glints: [circle(194, 265, 4.5), circle(240, 265, 4.5)],
    look: 7,
    smile: { d: 'M200 304 q14 12 28 0', width: 7 }
  },
  amber: {
    color: '#e9b02c',
    body: { cx: 352, cy: 188, rx: 56, ry: 52 },
    tilt: { deg: 12, x: 352, y: 186 },
    eyes: [
      { cx: 338, cy: 180, rx: 8.5, ry: 10.5 },
      { cx: 366, cy: 180, rx: 8.5, ry: 10.5 }
    ],
    glints: [circle(340.5, 176.5, 3), circle(368.5, 176.5, 3)],
    look: 5
  },
  blue: {
    color: '#7f9ff5',
    body: { cx: 382, cy: 318, rx: 40, ry: 37 },
    tilt: { deg: -14, x: 380, y: 318 },
    eyes: [
      { cx: 372, cy: 312, rx: 6.5, ry: 8 },
      { cx: 392, cy: 312, rx: 6.5, ry: 8 }
    ],
    glints: [circle(374, 309.5, 2.4), circle(394, 309.5, 2.4)],
    look: 4
  }
}

/** The smile's other moods, same commands as the icon's so the browser can morph between them. */
export const SMILE = {
  rest: 'M200 304 q14 12 28 0',
  cheer: 'M195 300 q19 22 38 0',
  wince: 'M201 309 q13 -7 26 0'
}

export const KINDS: BlobKind[] = ['clay', 'amber', 'blue']

/** The squircle behind the blobs. */
export const TILE = { x: 24, size: 464, radius: 112 }

const pct = (n: number): string => `${+(n * 100).toFixed(4)}%`

/** CSS box of an ellipse inside a parent box (both in icon units), in percent of the parent. */
export function place(e: Ellipse, parent: { x: number; y: number; w: number; h: number }): React.CSSProperties {
  return {
    position: 'absolute',
    left: pct((e.cx - e.rx - parent.x) / parent.w),
    top: pct((e.cy - e.ry - parent.y) / parent.h),
    width: pct((2 * e.rx) / parent.w),
    height: pct((2 * e.ry) / parent.h)
  }
}

export const STAGE = { x: 0, y: 0, w: ICON, h: ICON }
export const boxOf = (e: Ellipse): { x: number; y: number; w: number; h: number } => ({
  x: e.cx - e.rx,
  y: e.cy - e.ry,
  w: 2 * e.rx,
  h: 2 * e.ry
})
