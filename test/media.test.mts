// Ticket pictures: which attachment a URL in ticket HTML means, the viewer's order, sizes, the viewer's zoom
// math, and the demo's generated pixel art.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import type { Attachment } from '../shared/board.ts'
import { attachmentIdIn, fileSize, safeFileName, ticketImages } from '../shared/media.mts'
import { fitScale, pinch, stepScale, toggleScale, zoomAround } from '../src/renderer/src/components/zoom.mts'
import { CHECK, desk, png } from '../src/main/jira/pixels.mts'

const SN = 'https://kanban.example.com'
const JIRA = 'https://acme.atlassian.net'

test('attachment ids in schnipsel and Jira URLs, relative or absolute, only on the tracker itself', () => {
  assert.equal(attachmentIdIn('/api/v1/attachments/14/content', SN), '14')
  assert.equal(attachmentIdIn(`${SN}/api/v1/attachments/15/content`, SN), '15')
  assert.equal(attachmentIdIn('/rest/api/3/attachment/content/10010', JIRA), '10010')
  assert.equal(attachmentIdIn(`${JIRA}/rest/api/2/attachment/thumbnail/10011`, JIRA), '10011')
  assert.equal(attachmentIdIn('/secure/attachment/10012/10012_shot.png', JIRA), '10012')
  assert.equal(attachmentIdIn(`${JIRA}/secure/thumbnail/10013/shot.png?default=false`, JIRA), '10013')
  // Another host, another path, nothing at all.
  assert.equal(attachmentIdIn('https://evil.example/api/v1/attachments/14/content', SN), null)
  assert.equal(attachmentIdIn('/api/v1/attachments/14', SN), null)
  assert.equal(attachmentIdIn(`${JIRA}/browse/ACME-1`, JIRA), null)
  assert.equal(attachmentIdIn(null, SN), null)
  assert.equal(attachmentIdIn('http://[bad', SN), null)
})

const att = (id: string, extra: Partial<Attachment> = {}): Attachment => ({
  id,
  name: 'image.png',
  size: 1000,
  type: 'image/png',
  image: true,
  width: 16,
  height: 16,
  ...extra
})

test('the viewer pages cover, description pictures, then the rest, each attachment once', () => {
  // A card imported from another board: the cover and both description pictures are attachments too, two share a file name.
  const list = [att('1'), att('2'), att('3', { cover: true }), att('4', { image: false, type: 'application/pdf' }), att('5')]
  assert.deepEqual(
    ticketImages(list, ['2', '1', '2', '9']).map((a) => a.id),
    ['3', '2', '1', '5']
  )
  assert.deepEqual(ticketImages([], ['1']), [])
})

test('file sizes read like a file manager', () => {
  assert.equal(fileSize(812), '812 B')
  assert.equal(fileSize(14_200), '14 KB')
  assert.equal(fileSize(2_400_000), '2.4 MB')
  assert.equal(fileSize(25_000_000), '25 MB')
})

test('file names from a tracker cannot leave the folder they are written to', () => {
  assert.equal(safeFileName('../../.bashrc'), 'bashrc')
  assert.equal(safeFileName('a/b\\c:d.txt'), 'c_d.txt')
  assert.equal(safeFileName('', 'attachment-4'), 'attachment-4')
})

test('fit shrinks big pictures and grows pixel art by whole multiples', () => {
  const box = { w: 1064, h: 864 }
  assert.equal(fitScale({ w: 2000, h: 1000 }, box), 0.5)
  assert.equal(fitScale({ w: 800, h: 500 }, box), 1)
  assert.equal(fitScale({ w: 16, h: 16 }, box), 32)
  assert.equal(fitScale({ w: 64, h: 32 }, box), 15)
  // Small but not pixel-art small: no growing.
  assert.equal(fitScale({ w: 300, h: 200 }, box), 1)
})

test('zooming keeps the point under the cursor in place', () => {
  const v = zoomAround({ scale: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 })
  assert.deepEqual(v, { scale: 2, x: -100, y: -50 })
  // The picture point under the cursor: (cursor - offset) / scale stays the same.
  assert.equal((100 - v.x) / v.scale, (100 - 0) / 1)
})

test('+/− step through whole multiples above 100 %', () => {
  assert.equal(stepScale(1, 1), 2)
  assert.equal(stepScale(2.4, 1), 3)
  assert.equal(stepScale(1, -1), 0.75)
  assert.equal(stepScale(32, 1), 32)
})

test('pinch scales with the finger distance around their middle', () => {
  const start = { scale: 1, x: 0, y: 0 }
  const v = pinch(start, { a: { x: -10, y: 0 }, b: { x: 10, y: 0 } }, { a: { x: -20, y: 0 }, b: { x: 20, y: 0 } })
  assert.deepEqual(v, { scale: 2, x: 0, y: 0 })
  const moved = pinch(start, { a: { x: 0, y: 0 }, b: { x: 20, y: 0 } }, { a: { x: 10, y: 0 }, b: { x: 30, y: 0 } })
  assert.deepEqual(moved, { scale: 1, x: 10, y: 0 })
})

test('double-click toggles fit and 100 %', () => {
  assert.equal(toggleScale(0.5, 0.5), 1)
  assert.equal(toggleScale(1, 0.5), 0.5)
  assert.equal(toggleScale(8, 8), 1)
  assert.equal(toggleScale(3, 8), 8)
  // When fit is 100 % already, 2× so the double-click does something.
  assert.equal(toggleScale(1, 1), 2)
})

/** Width, height and raw scanlines of a PNG from png(). */
function decode(buf: Buffer): { w: number; h: number; rows: Buffer } {
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const w = buf.readUInt32BE(16)
  const h = buf.readUInt32BE(20)
  const idat = buf.indexOf('IDAT')
  const len = buf.readUInt32BE(idat - 4)
  return { w, h, rows: inflateSync(buf.subarray(idat + 4, idat + 4 + len)) }
}

test('the demo pixel art is valid PNG of the drawn size', () => {
  const one = decode(png(2, 1, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 128])))
  assert.equal(one.w, 2)
  assert.deepEqual([...one.rows], [0, 255, 0, 0, 255, 0, 0, 255, 128])
  assert.deepEqual([decode(CHECK).w, decode(CHECK).h], [16, 16])
  const c = decode(desk())
  assert.deepEqual([c.w, c.h, c.rows.length], [64, 32, 32 * (64 * 4 + 1)])
})
