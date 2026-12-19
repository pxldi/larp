// The middle click: its mouseup is cancelled, so X11 does not paste the primary selection.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksPaste, guardMiddlePaste } from '../src/renderer/src/lib/middlepaste.mts'

test('only a middle click is kept from pasting', () => {
  assert.deepEqual([0, 1, 2].map((button) => blocksPaste({ button })), [false, true, false])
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
