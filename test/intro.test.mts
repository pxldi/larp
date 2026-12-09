// Which start gets the intro, the loader or nothing, and the geometry of the flight and the gaze.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrival, flight, gaze, type StartFacts } from '../src/renderer/src/intro/plan.mts'

const fresh: StartFacts = { replay: false, demo: false, reload: false, introState: null, usedBefore: false }

test('a first start gets the intro', () => {
  assert.equal(arrival(fresh), 'intro')
})

test('an intro quit halfway plays again', () => {
  assert.equal(arrival({ ...fresh, introState: 'pending', usedBefore: true }), 'intro')
})

test('after the intro, and on installs from before it, every start gets the loader', () => {
  assert.equal(arrival({ ...fresh, introState: 'done' }), 'loader')
  assert.equal(arrival({ ...fresh, usedBefore: true }), 'loader')
})

test('demo mode gets the loader even on a fresh profile', () => {
  assert.equal(arrival({ ...fresh, demo: true }), 'loader')
})

test('a reload (the daemon came back) shows the app at once', () => {
  assert.equal(arrival({ ...fresh, introState: 'done', reload: true }), 'none')
  assert.equal(arrival({ ...fresh, reload: true }), 'none')
})

test('WUSEL_INTRO=1 replays the intro over everything', () => {
  assert.equal(arrival({ ...fresh, replay: true, demo: true, reload: true, introState: 'done' }), 'intro')
})

test('the flight puts the stage centre on the target centre at its size', () => {
  const m = flight({ x: 500, y: 300, width: 120, height: 120 }, { x: 44, y: 9, width: 18, height: 18 })
  assert.deepEqual(m, { dx: 53 - 560, dy: 18 - 360, k: 0.15 })
})

test('the eyes reach their limit far away, less up close, and rest on the point itself', () => {
  const far = gaze({ x: 0, y: 0 }, { x: 1000, y: 0 }, 6)
  assert.deepEqual(far, { x: 6, y: 0 })
  const near = gaze({ x: 0, y: 0 }, { x: 0, y: 110 }, 6, 220)
  assert.ok(Math.abs(near.y - 3) < 1e-9 && Math.abs(near.x) < 1e-9)
  assert.deepEqual(gaze({ x: 5, y: 5 }, { x: 5, y: 5 }, 6), { x: 0, y: 0 })
})
