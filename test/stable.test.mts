// stableObject: the board context and the drag handlers keep their identity across app renders that change nothing in them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { overlay, stableObject } from '../src/renderer/src/lib/stable.ts'

type Fns = Parameters<typeof stableObject>[2]

test('new functions alone keep the object', () => {
  const fns: Fns = new Map()
  const data = { n: 1 }
  const a = stableObject(null, { data, f: () => 1 }, fns)
  const b = stableObject(a, { data, f: () => 2 }, fns)
  assert.equal(b, a)
  // The kept stand-in calls the latest function.
  assert.equal(b.f(), 2)
})

test('a changed field makes a new object, with the same stand-ins', () => {
  const fns: Fns = new Map()
  const a = stableObject(null, { data: { n: 1 }, f: () => 1 }, fns)
  const b = stableObject(a, { data: { n: 1 }, f: () => 1 }, fns)
  assert.notEqual(b, a)
  assert.equal(b.f, a.f)
})

test('a field that comes or goes makes a new object', () => {
  const fns: Fns = new Map()
  const a = stableObject<Record<string, unknown>>(null, { x: 1 }, fns)
  assert.notEqual(stableObject(a, { x: 1, y: 2 }, fns), a)
  const b = stableObject<Record<string, unknown>>(null, { x: 1, y: 2 }, fns)
  assert.notEqual(stableObject(b, { x: 1 }, fns), b)
})

test('a stand-in passes its arguments and return value through', () => {
  const fns: Fns = new Map()
  const o = stableObject(null, { add: (a: number, b: number) => a + b }, fns)
  assert.equal(o.add(2, 3), 5)
})

test('overlay reads the base each time, and its own fields win', () => {
  const latest = { n: 1, show: (id: string) => `base ${id}` }
  // A stand-in for useLatest: one object whose fields read the latest value.
  const base = {} as typeof latest
  for (const k of Object.keys(latest)) Object.defineProperty(base, k, { enumerable: true, get: () => latest[k as keyof typeof latest] })
  const o = overlay(base, { show: (id: string) => `pane ${id}` })
  const spread = { ...base }
  latest.n = 2
  assert.equal(o.n, 2)
  assert.equal(o.show('x'), 'pane x')
  // A spread keeps the value each field had when it was made.
  assert.equal(spread.n, 1)
})
