// The docked side panel (lib/sidedock.mts): its default width, the old stored default, and when opening or
// closing it slides. sidepanel.ts runs every stored width through storedWidth when it reads a session's state.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const { dockInstant, dockWidth, HANDLE, keptSide, SIDE_DEFAULT, SIDE_MIN, storedWidth } = await import('../src/renderer/src/lib/sidedock.mts')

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

test('a side view stays mounted once it has shown, until its tab closes', () => {
  // Opening the panel on Changes mounts only Changes; a tab in the strip that never showed is not mounted.
  let kept = keptSide([], 'changes', ['changes', 'files', 'terminal'])
  assert.deepEqual(kept, ['changes'])
  kept = keptSide(kept, 'terminal', ['changes', 'files', 'terminal'])
  assert.deepEqual(kept, ['changes', 'terminal'])
  // Back to Changes: nothing new, and the same array, so nothing renders for it.
  const same = keptSide(kept, 'changes', ['changes', 'files', 'terminal'])
  assert.equal(same, kept)
  // The launcher (no tab shown) keeps every view.
  assert.equal(keptSide(kept, null, ['changes', 'files', 'terminal']), kept)
  // Closing a tab drops its view, shown or not.
  kept = keptSide(kept, 'changes', ['changes', 'files'])
  assert.deepEqual(kept, ['changes'])
  kept = keptSide(kept, 'files', ['files'])
  assert.deepEqual(kept, ['files'])
  // A view no longer offered (the vault without its folder) is not in the open list and drops out too.
  assert.deepEqual(keptSide(['files', 'vault'], 'vault', ['files']), ['files'])
  // A tab opened again later mounts again.
  assert.deepEqual(keptSide(['files'], 'changes', ['files', 'changes']), ['files', 'changes'])
})
