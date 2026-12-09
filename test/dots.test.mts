// The loader patterns and the morph between them: values stay in range, a morph never goes dark
// between two kinds of work, and the start lights the centre first.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brightness, delayOf, FLOOR, MORPH_MS, progress, STILL_AFTER, WORKING, type DotKind } from '../src/renderer/src/components/dots/patterns.mts'

const ALL: DotKind[] = [...WORKING, 'idle', 'done', 'off']
const times = Array.from({ length: 400 }, (_, k) => k * 0.0137)

test('every pattern stays between 0 and 1 on both grid sizes', () => {
  for (const n of [3, 5])
    for (const kind of ALL)
      for (const t of times)
        for (let i = 0; i < n * n; i++) {
          const v = brightness(kind, i, n, t)
          assert.ok(v >= 0 && v <= 1 && Number.isFinite(v), `${kind} n=${n} i=${i} t=${t}: ${v}`)
        }
})

test('working patterns never let a dot go below the floor', () => {
  for (const kind of WORKING)
    for (const t of times)
      for (let i = 0; i < 25; i++) assert.ok(brightness(kind, i, 5, t) >= FLOOR - 1e-9, `${kind} i=${i} t=${t}`)
})

test('no pattern jumps from one frame to the next', () => {
  for (const n of [3, 5])
    for (const kind of ALL)
      for (let f = 1; f < 600; f++)
        for (let i = 0; i < n * n; i++) {
          const a = brightness(kind, i, n, (f - 1) / 60)
          const b = brightness(kind, i, n, f / 60)
          assert.ok(Math.abs(a - b) < 0.45, `${kind} n=${n} dot ${i} frame ${f}: ${a.toFixed(2)}→${b.toFixed(2)}`)
        }
})

test('working patterns move, still ones stop', () => {
  for (const kind of WORKING) {
    const a = Array.from({ length: 25 }, (_, i) => brightness(kind, i, 5, 0.4))
    const b = Array.from({ length: 25 }, (_, i) => brightness(kind, i, 5, 0.9))
    assert.notDeepEqual(a, b, kind)
    assert.equal(STILL_AFTER[kind], Infinity)
  }
  for (const kind of ['idle', 'done', 'off'] as const) {
    const t = STILL_AFTER[kind]
    const a = Array.from({ length: 25 }, (_, i) => brightness(kind, i, 5, t))
    const b = Array.from({ length: 25 }, (_, i) => brightness(kind, i, 5, t + 10))
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 0.01), kind)
  }
})

/** The engine's blend for one dot: from one pattern to another, `ms` into the morph. */
const blend = (from: DotKind, to: DotKind, i: number, ms: number, t: number): number => {
  const a = brightness(from, i, 5, t)
  return a + (brightness(to, i, 5, t) - a) * progress(i, 5, ms)
}

test('a morph between two kinds of work never goes dark and never jumps', () => {
  for (const from of WORKING)
    for (const to of WORKING) {
      if (from === to) continue
      let prev: number[] | null = null
      for (let ms = 0; ms <= MORPH_MS; ms += 1000 / 60) {
        const t = 1 + ms / 1000
        const frame = Array.from({ length: 25 }, (_, i) => blend(from, to, i, ms, t))
        const total = frame.reduce((s, v) => s + v, 0)
        assert.ok(total >= 25 * FLOOR - 1e-6, `${from}→${to} at ${ms} ms: ${total}`)
        // The blend itself adds at most one eased step per frame on top of the patterns' own motion.
        if (prev) for (let i = 0; i < 25; i++) assert.ok(Math.abs(frame[i] - prev[i]) < 0.45, `${from}→${to} dot ${i} at ${ms} ms`)
        prev = frame
      }
      for (let i = 0; i < 25; i++) assert.equal(progress(i, 5, MORPH_MS), 1)
    }
})

test('the stagger starts in the centre and reaches the corners last', () => {
  const centre = delayOf(12, 5)
  for (const corner of [0, 4, 20, 24]) assert.ok(delayOf(corner, 5) > centre + 100)
  for (let i = 0; i < 25; i++) assert.ok(delayOf(i, 5) >= 0 && delayOf(i, 5) <= MORPH_MS)
  assert.equal(progress(12, 5, 0), 0)
})

test('done settles into a dimmer tick', () => {
  const tick = [10, 16, 12, 8, 4]
  for (const i of tick) assert.ok(brightness('done', i, 5, 0.2) > brightness('done', i, 5, 2) + 0.2)
  for (const i of tick) assert.ok(brightness('done', i, 5, 2) > brightness('done', 0, 5, 2) + 0.3)
})
