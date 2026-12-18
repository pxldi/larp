import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { videoRange, videoResponse } from '../src/main/video-response.mts'

test('local clips accept single byte ranges and reject empty, reversed and out-of-bounds requests', () => {
  assert.deepEqual(videoRange('bytes=2-5', 8), { start: 2, end: 5 })
  assert.deepEqual(videoRange('bytes=5-', 8), { start: 5, end: 7 })
  assert.deepEqual(videoRange('bytes=0-18', 8), { start: 0, end: 7 })
  assert.deepEqual(videoRange('bytes=-2', 8), { start: 6, end: 7 })
  for (const range of ['bytes=-0', 'bytes=8-', 'bytes=5-3', 'bytes=-', 'bytes=1-2,4-6', 'other=2-3'])
    assert.equal(videoRange(range, 8), null)
  assert.equal(videoRange('bytes=0-', 0), null)
})

test('the video protocol returns the requested bytes with the original file length', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-clip-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'clip.mp4')
  await writeFile(file, '01234567')
  const get = (range?: string) => videoResponse(file, new Request('adfile:///clip.mp4', { headers: range ? { range } : {} }))
  const slice = await get('bytes=3-5')
  assert.equal(slice.status, 206)
  assert.equal(slice.headers.get('content-range'), 'bytes 3-5/8')
  assert.equal(slice.headers.get('content-length'), '3')
  assert.equal(await slice.text(), '345')
  const whole = await get()
  assert.equal(whole.status, 200)
  assert.equal(await whole.text(), '01234567')
  const bad = await get('bytes=8-')
  assert.equal(bad.status, 416)
  assert.equal(bad.headers.get('content-range'), 'bytes */8')
})
