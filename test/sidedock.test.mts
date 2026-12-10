// The docked side panel (lib/sidedock.mts): its default width, the old stored default, and when opening or
// closing it slides. sidepanel.ts runs every stored width through storedWidth when it reads a session's state.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const { dockInstant, dockWidth, HANDLE, SIDE_DEFAULT, SIDE_MIN, storedWidth } = await import('../src/renderer/src/lib/sidedock.mts')

test('a dragged width is kept, the old default and junk give the default', () => {
  assert.equal(storedWidth(372), 372)
  assert.equal(storedWidth(372.4), 372)
  assert.equal(storedWidth(480), null)
  assert.equal(storedWidth(null), null)
  assert.equal(storedWidth(undefined), null)
  assert.equal(storedWidth('400'), null)
  assert.equal(storedWidth(Number.NaN), null)
  assert.equal(storedWidth(0), null)
  assert.equal(storedWidth(120), SIDE_MIN)
})

test('the default is 360 px within 40 % of the pane, plus the handle', () => {
  assert.equal(SIDE_DEFAULT, 360)
  assert.equal(dockWidth(null), `calc(min(360px, 40%) + ${HANDLE}px)`)
  assert.equal(dockWidth(400), `${400 + HANDLE}px`)
})

test('the panel slides only when it opens or closes on the session the pane already shows', () => {
  const base = { was: 's1', now: 's1', popped: false, zen: false, acted: false }
  assert.equal(dockInstant(base), false)
  // A tab switch to a session whose panel is in another state.
  assert.equal(dockInstant({ ...base, now: 's2' }), true)
  assert.equal(dockInstant({ ...base, was: undefined }), true)
  // Popped out: the panel moves to a pane of its own.
  assert.equal(dockInstant({ ...base, popped: true }), true)
  // Zen: only right after I pressed something.
  assert.equal(dockInstant({ ...base, zen: true, acted: true }), false)
  assert.equal(dockInstant({ ...base, zen: true, acted: false }), true)
})
