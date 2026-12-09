// The office's crew: the three blob shapes every desk's figure is drawn from, in a 512-unit space. A lead is the
// big clay one, a helper the small blue one, everyone else the amber one. They came from wusel's icon and stay
// as the office's characters; LARP's own icon is the hat (build/larp.svg, intro/hat.tsx).

export type BlobKind = 'clay' | 'amber' | 'blue'

interface Ellipse {
  cx: number
  cy: number
  rx: number
  ry: number
}

interface BlobShape {
  color: string
  body: Ellipse
  eyes: [Ellipse, Ellipse]
  glints: [Ellipse, Ellipse]
}

const circle = (cx: number, cy: number, r: number): Ellipse => ({ cx, cy, rx: r, ry: r })

export const INK = '#1b1c20'

export const BLOBS: Record<BlobKind, BlobShape> = {
  clay: {
    color: '#e08a65',
    body: { cx: 214, cy: 286, rx: 92, ry: 84 },
    eyes: [
      { cx: 190, cy: 270, rx: 13, ry: 16 },
      { cx: 236, cy: 270, rx: 13, ry: 16 }
    ],
    glints: [circle(194, 265, 4.5), circle(240, 265, 4.5)]
  },
  amber: {
    color: '#e9b02c',
    body: { cx: 352, cy: 188, rx: 56, ry: 52 },
    eyes: [
      { cx: 338, cy: 180, rx: 8.5, ry: 10.5 },
      { cx: 366, cy: 180, rx: 8.5, ry: 10.5 }
    ],
    glints: [circle(340.5, 176.5, 3), circle(368.5, 176.5, 3)]
  },
  blue: {
    color: '#7f9ff5',
    body: { cx: 382, cy: 318, rx: 40, ry: 37 },
    eyes: [
      { cx: 372, cy: 312, rx: 6.5, ry: 8 },
      { cx: 392, cy: 312, rx: 6.5, ry: 8 }
    ],
    glints: [circle(374, 309.5, 2.4), circle(394, 309.5, 2.4)]
  }
}
