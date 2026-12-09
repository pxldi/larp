// Pixel art for the demo board, drawn in code so no picture files ship with wusel: a tiny PNG encoder and
// a few sprites. No Electron in here, so node --test runs it.
import { crc32, deflateSync } from 'node:zlib'

type RGB = [number, number, number]

/** An RGBA PNG. `px` holds width × height × 4 bytes. */
export function png(width: number, height: number, px: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(type, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
    return Buffer.concat([head, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const rows = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) {
    rows[y * (width * 4 + 1)] = 0 // no filter
    Buffer.from(px.buffer, px.byteOffset + y * width * 4, width * 4).copy(rows, y * (width * 4 + 1) + 1)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** A sprite from rows of palette letters; '.' is transparent. */
export function sprite(rows: string[], palette: Record<string, RGB>): Buffer {
  const w = rows[0].length
  const px = new Uint8Array(w * rows.length * 4)
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const c = palette[ch]
      if (!c) return
      px.set([...c, 255], (y * w + x) * 4)
    })
  )
  return png(w, rows.length, px)
}

const P: Record<string, RGB> = {
  k: [28, 24, 34],
  w: [240, 234, 220],
  g: [176, 168, 156],
  r: [200, 64, 58],
  d: [120, 36, 40],
  y: [236, 184, 72],
  b: [122, 78, 48],
  n: [84, 52, 34],
  t: [60, 120, 96],
  s: [92, 86, 104]
}

export const CHECK = sprite(
  [
    '................',
    '..kkkkkkkkkkkk..',
    '.kwwwwwwwwwwwwk.',
    '.kwwwwwwwwwwtwk.',
    '.kwwwwwwwwwttwk.',
    '.kwwwwwwwwttwwk.',
    '.kwwwwwwwttwwwk.',
    '.kwtwwwwttwwwwk.',
    '.kwttwwttwwwwwk.',
    '.kwwttttwwwwwwk.',
    '.kwwwttwwwwwwwk.',
    '.kwwwwwwwwwwwwk.',
    '.kgwwwwwwwwwwgk.',
    '.kggggggggggggk.',
    '..kkkkkkkkkkkk..',
    '................'
  ],
  P
)

export const PLANT = sprite(
  [
    '................',
    '.......t........',
    '......ttt..t....',
    '..t...ttt.tt....',
    '..tt..tt.ttt....',
    '...tt.t.ttt.....',
    '....ttttt.......',
    '......t.........',
    '....rrrrrrrr....',
    '....dddddddd....',
    '.....rrrrrr.....',
    '.....rrrrrr.....',
    '.....rrrrrr.....',
    '......dddd......',
    '................',
    '................'
  ],
  P
)

/** A desk under a window with a lamp, a screen and a plant: the card's cover, 64 × 32. */
export function desk(): Buffer {
  const w = 64
  const h = 32
  const px = new Uint8Array(w * h * 4)
  const put = (x: number, y: number, c: RGB): void => {
    if (x >= 0 && y >= 0 && x < w && y < h) px.set([...c, 255], (y * w + x) * 4)
  }
  const rect = (x0: number, y0: number, rw: number, rh: number, c: RGB): void => {
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) put(x, y, c)
  }
  rect(0, 0, w, 24, P.s) // wall
  for (let x = 0; x < w; x += 4) rect(x, 0, 1, 24, [84, 78, 96]) // wallpaper stripes
  rect(0, 24, w, 8, P.b) // floor
  for (let x = 0; x < w; x += 8) rect(x, 24, 1, 8, P.n)
  // A window with a dusk sky.
  rect(6, 3, 16, 12, P.k)
  rect(7, 4, 14, 10, [236, 150, 110])
  rect(7, 9, 14, 5, [150, 100, 150])
  rect(13, 4, 1, 10, P.k)
  // The desk, a screen with a green line of text, a lamp.
  rect(26, 18, 32, 2, P.n)
  rect(28, 20, 2, 8, P.n)
  rect(54, 20, 2, 8, P.n)
  rect(34, 9, 14, 9, P.k)
  rect(35, 10, 12, 6, [40, 60, 70])
  rect(36, 11, 7, 1, P.t)
  rect(36, 13, 5, 1, P.t)
  rect(40, 16, 2, 2, P.k)
  rect(51, 10, 1, 8, P.k)
  rect(49, 8, 5, 2, P.y)
  // A plant on the floor.
  rect(59, 26, 4, 4, P.r)
  for (const [dx, dy] of [[0, 0], [1, -1], [2, -2], [3, -1], [1, 1], [2, 0]]) put(59 + dx, 24 + dy, P.t)
  return png(w, h, px)
}

/** A larger picture (a dusk sky over hills), 800 × 500, so the grid and the viewer also see one to shrink. */
export function dusk(): Buffer {
  const w = 800
  const h = 500
  const px = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const hill = 330 + 40 * Math.sin(x / 90) + 20 * Math.sin(x / 31)
      const t = y / h
      const c: RGB =
        y > hill
          ? [40 + 20 * t, 60 + 30 * t, 52]
          : [Math.round(250 - 170 * t), Math.round(170 - 110 * t), Math.round(120 + 40 * t)]
      px.set([...c, 255], (y * w + x) * 4)
    }
  return png(w, h, px)
}
