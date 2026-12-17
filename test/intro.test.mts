import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrival, type StartFacts } from '../src/renderer/src/intro/plan.mts'

const fresh: StartFacts = { replay: false, demo: false, reload: false, introState: null, usedBefore: false }

test('a first start gets the intro', () => {
  assert.equal(arrival(fresh), 'intro')
})

test('an intro quit halfway plays again', () => {
  assert.equal(arrival({ ...fresh, introState: 'pending', usedBefore: true }), 'intro')
})

test('after the intro, and on installs from before it, starts open straight into the app', () => {
  assert.equal(arrival({ ...fresh, introState: 'done' }), 'none')
  assert.equal(arrival({ ...fresh, usedBefore: true }), 'none')
})

test('demo mode skips the intro even on a fresh profile', () => {
  assert.equal(arrival({ ...fresh, demo: true }), 'none')
})

test('a reload (the daemon came back) shows the app at once', () => {
  assert.equal(arrival({ ...fresh, introState: 'done', reload: true }), 'none')
  assert.equal(arrival({ ...fresh, reload: true }), 'none')
})

test('LARP_INTRO=1 replays the intro over everything', () => {
  assert.equal(arrival({ ...fresh, replay: true, demo: true, reload: true, introState: 'done' }), 'intro')
})
