// The size of a picture in a chat before it loads, from its data: URL's header.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { imageSize, rememberSize, sizeFromBytes } from '../src/renderer/src/lib/imagesize.mts'

const png = (w: number, h: number): Buffer => {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)])
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(10))), chunk('IEND', Buffer.alloc(0))])
}

test('PNG, GIF and JPEG headers give the size', () => {
  assert.deepEqual(sizeFromBytes(png(640, 360)), { w: 640, h: 360 })
  const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02])
  assert.deepEqual(sizeFromBytes(gif), { w: 800, h: 600 })
  // SOI, an APP0 block of 16 bytes, then SOF0 with height 480 and width 1024.
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0)]
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x04, 0x00, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  assert.deepEqual(sizeFromBytes(Uint8Array.from([0xff, 0xd8, ...app0, ...sof])), { w: 1024, h: 480 })
  assert.equal(sizeFromBytes(Uint8Array.from([1, 2, 3, 4])), null)
})

test('a data: URL is read once; other pictures are known after they loaded', () => {
  const url = `data:image/png;base64,${png(300, 200).toString('base64')}`
  assert.deepEqual(imageSize(url), { w: 300, h: 200 })
  assert.equal(imageSize('adfile:///tmp/a.png'), null)
  rememberSize('adfile:///tmp/a.png', 50, 40)
  assert.deepEqual(imageSize('adfile:///tmp/a.png'), { w: 50, h: 40 })
})
