// The pane layout: which saved tabs belong to an extension, and the tab operations the keys and opens use.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findPane, isExtTab, type Node, open, openNext, type Pane, setSession, shiftTab, stepTab, tabToPane } from '../src/renderer/src/lib/layout.ts'

test('the office and the other built-in tabs are not extension tabs', () => {
  for (const tab of ['@board', '@board:jira', '@ticket', '@office', '@forge', '@cf:https://wiki.example.com/x', '@t:PROJ-123', '@side:abc'])
    assert.equal(isExtTab(tab), false, tab)
  assert.equal(isExtTab('@chat'), true)
  assert.equal(isExtTab('a1b2c3'), false)
})

// Tab keys and tab opens: pure layout operations on a pane tree.
const pane = (id: string, tabs: string[], session = tabs[0] ?? null): Pane => ({ t: 'pane', id, tabs, session })
const row = (...kids: Pane[]): Node => ({ t: 'split', id: 'row', dir: 'row', kids, sizes: kids.map(() => 1 / kids.length) })
const tabsOf = (n: Node, id: string): { tabs: string[]; session: string | null } => {
  const p = findPane(n, id)!
  return { tabs: p.tabs, session: p.session }
}

test('a tab opened from another goes right after it; a plain open goes at the end', () => {
  const root = pane('p', ['a', 'b', 'c', 'd'], 'b')
  assert.deepEqual(tabsOf(openNext(root, 'p', '@ticket'), 'p'), { tabs: ['a', 'b', '@ticket', 'c', 'd'], session: '@ticket' })
  assert.deepEqual(tabsOf(setSession(root, 'p', '@ticket'), 'p'), { tabs: ['a', 'b', 'c', 'd', '@ticket'], session: '@ticket' })
  // From the last tab it is the end anyway.
  assert.deepEqual(tabsOf(openNext(pane('p', ['a', 'b'], 'b'), 'p', 'x'), 'p').tabs, ['a', 'b', 'x'])
  // Opening two in a row from the same tab keeps them in the order they were opened.
  const two = openNext(openNext(root, 'p', 'x'), 'p', 'y')
  assert.deepEqual(tabsOf(two, 'p').tabs, ['a', 'b', 'x', 'y', 'c', 'd'])
})

test('a tab the pane already has stays where it is when it opens again', () => {
  const root = pane('p', ['a', 'b', 'c'], 'a')
  assert.deepEqual(tabsOf(openNext(root, 'p', 'c'), 'p'), { tabs: ['a', 'b', 'c'], session: 'c' })
})

test('a tab opened next to another moves out of the pane it was in', () => {
  const root = row(pane('l', ['a', 'b'], 'a'), pane('r', ['x', 'y'], 'x'))
  const r = openNext(root, 'l', 'y')
  assert.deepEqual(tabsOf(r, 'l'), { tabs: ['a', 'y', 'b'], session: 'y' })
  assert.deepEqual(tabsOf(r, 'r'), { tabs: ['x'], session: 'x' })
})

test('open puts a session after the current tab only in the pane it was asked from', () => {
  const root = row(pane('l', ['a', 'b', 'c'], 'a'), pane('r', ['x'], 'x'))
  assert.deepEqual(tabsOf(open(root, 'n', 'l', 'l').root, 'l').tabs, ['a', 'n', 'b', 'c'])
  // The sidebar and the palette name no pane: the end.
  assert.deepEqual(tabsOf(open(root, 'n', 'l').root, 'l').tabs, ['a', 'b', 'c', 'n'])
  // Already shown: it comes forward where it is.
  const shown = open(root, 'x', 'l', 'l')
  assert.equal(shown.pane, 'r')
  assert.deepEqual(tabsOf(shown.root, 'l').tabs, ['a', 'b', 'c'])
})

test('a session asked for from a board pane opens at the end of a session pane', () => {
  const root = row(pane('board', ['@board', '@ticket'], '@board'), pane('s', ['a', 'b'], 'a'))
  const r = open(root, 'n', 'board', 'board')
  assert.equal(r.pane, 's')
  assert.deepEqual(tabsOf(r.root, 's').tabs, ['a', 'b', 'n'])
})

test('stepping tabs wraps around both ends', () => {
  const root = pane('p', ['a', 'b', 'c'], 'c')
  assert.equal(tabsOf(stepTab(root, 'p', 1), 'p').session, 'a')
  assert.equal(tabsOf(stepTab(root, 'p', -1), 'p').session, 'b')
  assert.equal(tabsOf(stepTab(pane('p', ['a', 'b', 'c'], 'a'), 'p', -1), 'p').session, 'c')
  // One tab: nothing to step to.
  const one = pane('p', ['a'])
  assert.equal(stepTab(one, 'p', 1), one)
})

test('the active tab moves one place left or right and stops at the ends', () => {
  const root = pane('p', ['a', 'b', 'c', 'd'], 'b')
  assert.deepEqual(tabsOf(shiftTab(root, 'p', -1), 'p'), { tabs: ['b', 'a', 'c', 'd'], session: 'b' })
  assert.deepEqual(tabsOf(shiftTab(root, 'p', 1), 'p'), { tabs: ['a', 'c', 'b', 'd'], session: 'b' })
  // There and back again.
  assert.deepEqual(tabsOf(shiftTab(shiftTab(root, 'p', 1), 'p', -1), 'p').tabs, ['a', 'b', 'c', 'd'])
  const first = pane('p', ['a', 'b'], 'a')
  assert.equal(shiftTab(first, 'p', -1), first)
  const last = pane('p', ['a', 'b'], 'b')
  assert.equal(shiftTab(last, 'p', 1), last)
  const empty = pane('p', [])
  assert.equal(shiftTab(empty, 'p', 1), empty)
})

test('the active tab moves into another pane, after the tab active there', () => {
  const root = row(pane('l', ['a', 'b', 'c'], 'b'), pane('r', ['x', 'y'], 'x'))
  const r = tabToPane(root, 'l', 'r')
  assert.deepEqual(tabsOf(r, 'r'), { tabs: ['x', 'b', 'y'], session: 'b' })
  // The pane it left shows its neighbour.
  assert.deepEqual(tabsOf(r, 'l'), { tabs: ['a', 'c'], session: 'c' })
  // And back.
  const back = tabToPane(r, 'r', 'l')
  assert.deepEqual(tabsOf(back, 'l'), { tabs: ['a', 'c', 'b'], session: 'b' })
  assert.deepEqual(tabsOf(back, 'r'), { tabs: ['x', 'y'], session: 'y' })
})

test('moving the last tab out of a pane closes that pane', () => {
  const root = row(pane('l', ['a'], 'a'), pane('r', ['x'], 'x'))
  const r = tabToPane(root, 'l', 'r')
  assert.equal(findPane(r, 'l'), undefined)
  assert.equal(r.t, 'pane')
  assert.deepEqual(tabsOf(r, 'r'), { tabs: ['x', 'a'], session: 'a' })
})

test('a tab does not move into its own pane, a missing pane or from an empty one', () => {
  const root = row(pane('l', ['a'], 'a'), pane('r', [], null))
  assert.equal(tabToPane(root, 'l', 'l'), root)
  assert.equal(tabToPane(root, 'l', 'nope'), root)
  assert.equal(tabToPane(root, 'r', 'l'), root)
})
