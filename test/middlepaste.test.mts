// The middle click outside the terminal: its mouseup is cancelled, so X11 does not paste the primary selection.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksPaste, guardMiddlePaste } from '../src/renderer/src/lib/middlepaste.mts'

const inside = (selector: string) => ({ closest: (s: string) => (s === selector ? {} : null) }) as unknown as EventTarget
const plain = { closest: () => null } as unknown as EventTarget

test('a middle click outside the terminal does not paste', () => {
  assert.equal(blocksPaste({ button: 1, target: plain }), true)
  assert.equal(blocksPaste({ button: 1, target: null }), true)
})

test('a middle click in the terminal pastes as in any Linux terminal', () => {
  assert.equal(blocksPaste({ button: 1, target: inside('.xterm') }), false)
})

test('the left and right buttons are left alone', () => {
  assert.equal(blocksPaste({ button: 0, target: plain }), false)
  assert.equal(blocksPaste({ button: 2, target: plain }), false)
})

for (const type of ['pointerup', 'mouseup']) {
  test(`the guard cancels a middle ${type} on the window and can be taken off again`, () => {
    const win = new EventTarget()
    const up = (button: number): Event => Object.assign(new Event(type, { cancelable: true }), { button })
    const off = guardMiddlePaste(win)
    const middle = up(1)
    win.dispatchEvent(middle)
    assert.equal(middle.defaultPrevented, true)
    const left = up(0)
    win.dispatchEvent(left)
    assert.equal(left.defaultPrevented, false)
    off()
    const after = up(1)
    win.dispatchEvent(after)
    assert.equal(after.defaultPrevented, false)
  })
}
