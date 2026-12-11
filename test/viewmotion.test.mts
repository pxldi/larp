// The motion the views share (lib/viewmotion.mts): when a change shows at once, and where the rows of a tree start
// their move when a folder opens or closes (side/treeMotion.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

const { quiet, rowMoves } = await import('../src/renderer/src/lib/viewmotion.mts')
const { markInput, resetInput } = await import('../src/renderer/src/lib/zen.mts')

test('outside zen nothing is quiet; in zen only right after a press or a key', () => {
  resetInput()
  assert.equal(quiet(false, 1000), false)
  assert.equal(quiet(true, 1000), true)
  markInput(1000)
  assert.equal(quiet(true, 1500), false)
  assert.equal(quiet(true, 1800), true)
  resetInput()
})

test('opening a folder: its entries come out from under it, the rows below move down', () => {
  const before = ['a', 'b', 'c']
  const after = ['a', 'b', 'b/1', 'b/2', 'c']
  const m = rowMoves(before, after)
  assert.deepEqual(m.get('b/1'), { from: -1, fresh: true })
  assert.deepEqual(m.get('b/2'), { from: -2, fresh: true })
  assert.deepEqual(m.get('c'), { from: -2, fresh: false })
  assert.equal(m.has('a'), false)
  assert.equal(m.has('b'), false)
})

test('closing a folder: the rows below move up from where they were', () => {
  const m = rowMoves(['a', 'b', 'b/1', 'b/2', 'c', 'd'], ['a', 'b', 'c', 'd'])
  assert.deepEqual([...m], [
    ['c', { from: 2, fresh: false }],
    ['d', { from: 2, fresh: false }]
  ])
})

test('a new first row starts above the list', () => {
  const m = rowMoves(['b'], ['a', 'b'])
  assert.deepEqual(m.get('a'), { from: -1, fresh: true })
  assert.deepEqual(m.get('b'), { from: -1, fresh: false })
})
