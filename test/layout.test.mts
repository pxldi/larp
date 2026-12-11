// The pane layout: which saved tabs belong to an extension, and the tab operations the keys and opens use.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropNew, FORGE, fillDraft, findPane, isDraftTab, isExtTab, isTool, keptTabs, type Node, OFFICE, open, openNext, type Pane, panes, parseLayout, prune, setSession, shiftTab, stepTab, tabToPane } from '../src/renderer/src/lib/layout.ts'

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

test('setting the tab a pane shows already keeps the same layout object', () => {
  const root = row(pane('p', ['a', 'b'], 'b'), pane('q', ['c'], 'c'))
  assert.equal(setSession(root, 'p', 'b'), root)
  assert.equal(openNext(root, 'q', 'c'), root)
  assert.notEqual(setSession(root, 'p', 'a'), root)
  // A session shown in another pane still moves.
  assert.deepEqual(tabsOf(setSession(root, 'p', 'c'), 'p'), { tabs: ['a', 'b', 'c'], session: 'c' })
})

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

// "New session" dragged from the sidebar onto a pane.
test('"New session" dropped on a tab bar is a new tab there, at that spot, and the active one', () => {
  const root = pane('p', ['a', 'b'], 'a')
  for (const [drop, at] of [
    [{ pane: 'p', kind: 'tab', index: 2 }, 2],
    [{ pane: 'p', kind: 'tab', index: 1 }, 1],
    [{ pane: 'p', kind: 'zone', zone: 'center' }, 2]
  ] as const) {
    const r = dropNew(root, drop)
    assert.equal(r.root.t, 'pane', JSON.stringify(drop))
    assert.equal(r.pane, 'p')
    const p = findPane(r.root, 'p')!
    assert.equal(p.tabs.length, 3)
    assert.ok(isDraftTab(p.tabs[at]), JSON.stringify(p.tabs))
    assert.equal(p.session, p.tabs[at])
  }
  // Two in a row are two tabs.
  const two = dropNew(dropNew(root, { pane: 'p', kind: 'tab', index: 2 }).root, { pane: 'p', kind: 'tab', index: 3 }).root
  assert.equal(new Set(findPane(two, 'p')!.tabs).size, 4)
})

test('"New session" dropped on a side of a pane splits it; on an empty pane it changes nothing', () => {
  const r = dropNew(pane('p', ['a', 'b'], 'a'), { pane: 'p', kind: 'zone', zone: 'left' })
  assert.equal(r.root.t, 'split')
  assert.deepEqual(tabsOf(r.root, r.pane), { tabs: [], session: null })
  assert.deepEqual(tabsOf(r.root, 'p').tabs, ['a', 'b'])
  const empty = pane('e', [])
  for (const drop of [{ pane: 'e', kind: 'tab', index: 0 }, { pane: 'e', kind: 'zone', zone: 'center' }, { pane: 'e', kind: 'zone', zone: 'right' }] as const) {
    const e = dropNew(empty, drop)
    assert.equal(e.root, empty)
    assert.equal(e.pane, 'e')
  }
})

test('a session started in a new-session tab takes that tab\'s place', () => {
  const d = '@draft:x1'
  const root = pane('p', ['a', d, 'b'], d)
  assert.deepEqual(tabsOf(fillDraft(root, 'p', d, 'n'), 'p'), { tabs: ['a', 'n', 'b'], session: 'n' })
  // The user went to another tab while it started: the tab is replaced where it is, and the active tab stays.
  assert.deepEqual(tabsOf(fillDraft(pane('p', ['a', d, 'b'], 'b'), 'p', d, 'n'), 'p'), { tabs: ['a', 'n', 'b'], session: 'b' })
  // The tab was moved to another pane meanwhile: the session goes there.
  const moved = row(pane('l', ['a'], 'a'), pane('r', ['x', d], d))
  const m = fillDraft(moved, 'l', d, 'n')
  assert.deepEqual(tabsOf(m, 'r'), { tabs: ['x', 'n'], session: 'n' })
  assert.deepEqual(tabsOf(m, 'l').tabs, ['a'])
  // The tab was closed meanwhile: a new tab in the pane it was started from.
  assert.deepEqual(tabsOf(fillDraft(pane('p', ['a'], 'a'), 'p', d, 'n'), 'p'), { tabs: ['a', 'n'], session: 'n' })
})

test('a running session picked in a new-session tab moves there, out of its old pane', () => {
  const d = '@draft:x1'
  const root = row(pane('l', ['a', d], d), pane('r', ['x', 'y'], 'x'))
  const r = fillDraft(root, 'l', d, 'y')
  assert.deepEqual(tabsOf(r, 'l'), { tabs: ['a', 'y'], session: 'y' })
  assert.deepEqual(tabsOf(r, 'r').tabs, ['x'])
  // One of the pane's own tabs: the new-session tab goes away and that tab comes forward.
  assert.deepEqual(tabsOf(fillDraft(pane('p', ['a', d, 'b'], d), 'p', d, 'b'), 'p'), { tabs: ['a', 'b'], session: 'b' })
})

test('a pane with a new-session tab still takes sessions, and the tab is no extension tab', () => {
  const d = '@draft:x1'
  const root = row(pane('board', ['@board'], '@board'), pane('s', ['a', d], d))
  const r = open(root, 'n', 'board')
  assert.equal(r.pane, 's')
  assert.deepEqual(tabsOf(r.root, 's').tabs, ['a', d, 'n'])
  assert.equal(isExtTab(d), false)
})

test('the Forge tab: one per window, opens where I am, survives the boot prune', () => {
  assert.ok(isTool(FORGE))
  const root = row(pane('a', ['s1', 's2'], 's1'), pane('b', ['@board']))
  // A tool tab opens in the focused pane, next to the tab it was asked from.
  const r = open(root, FORGE, 'a', 'a')
  assert.equal(r.pane, 'a')
  assert.deepEqual(tabsOf(r.root, 'a'), { tabs: ['s1', FORGE, 's2'], session: FORGE })
  // Asked for again from elsewhere: the tab it has comes to the front, no second one.
  const again = open(setSession(r.root, 'a', 's2'), FORGE, 'b')
  assert.equal(again.pane, 'a')
  assert.equal(panes(again.root).flatMap((p) => p.tabs).filter((t) => t === FORGE).length, 1)
  assert.equal(findPane(again.root, 'a')!.session, FORGE)
  // The boot keeps tool tabs that belong to no extension (App.tsx: isTool && keepTab).
  const kept = prune(r.root, (id) => (isTool(id) && !isExtTab(id)) || id.startsWith('s'))
  assert.deepEqual(tabsOf(kept, 'a').tabs, ['s1', FORGE, 's2'])
})

// The vault was removed on 2026-12-11; layouts saved before still name its tabs. The office was removed with it
// by mistake and came back; its tab loads as it was saved.
test('a saved layout loads without vault tabs and keeps the office', () => {
  // The vault tab was the shown one: its neighbour shows.
  const shown = parseLayout(JSON.stringify(row(pane('a', ['s1', '@vault', 's2'], '@vault'), pane('b', ['@board']))))!
  assert.deepEqual(tabsOf(shown, 'a'), { tabs: ['s1', 's2'], session: 's2' })
  assert.deepEqual(tabsOf(shown, 'b'), { tabs: ['@board'], session: '@board' })
  // A pane with nothing but the vault closes; the split goes with it.
  const solo = parseLayout(JSON.stringify(row(pane('a', ['s1', '@vault:note']), pane('v', ['@vault']))))!
  assert.deepEqual(panes(solo).map((p) => p.id), ['a'])
  assert.deepEqual(tabsOf(solo, 'a'), { tabs: ['s1'], session: 's1' })
  // The office stays, shown, and its pane with it; the vault beside it goes.
  const office = parseLayout(JSON.stringify(row(pane('a', ['s1']), pane('o', [OFFICE, '@vault'], OFFICE))))!
  assert.deepEqual(panes(office).map((p) => p.id), ['a', 'o'])
  assert.deepEqual(tabsOf(office, 'o'), { tabs: [OFFICE], session: OFFICE })
  // The last pane stays, empty.
  const last = parseLayout(JSON.stringify(pane('v', ['@vault', '@vault:x'], '@vault')))!
  assert.deepEqual(last, { t: 'pane', id: 'v', tabs: [], session: null })
  // Panes from before tabs: one whose one session was the office keeps it, one whose session was the vault closes.
  const old = parseLayout(
    JSON.stringify({ t: 'split', id: 'r', dir: 'row', sizes: [0.4, 0.3, 0.3], kids: [{ t: 'pane', id: 'a', session: 's1' }, { t: 'pane', id: 'o', session: OFFICE }, { t: 'pane', id: 'v', session: '@vault' }] })
  )!
  assert.deepEqual(panes(old).map((p) => [p.id, p.tabs]), [['a', ['s1']], ['o', [OFFICE]]])
  // Other tool tabs and an extension's own tab stay for the boot to decide.
  const rest = parseLayout(JSON.stringify(pane('a', ['@forge', '@board:jira', '@chat', '@officer', 's1'], '@forge')))!
  assert.deepEqual(tabsOf(rest, 'a').tabs, ['@forge', '@board:jira', '@chat', '@officer', 's1'])
  // Nothing stored, or something broken: no layout.
  assert.equal(parseLayout(null), null)
  assert.equal(parseLayout('{not json'), null)
  assert.equal(parseLayout('"x"'), null)
})

// The tabs a pane keeps mounted while hidden: the shown one first, then the ones shown before it.
test('a pane keeps the tabs shown last, the shown one first, up to the cap', () => {
  const tabs = ['a', 'b', 'c', 'd', 'e', 'f', '@board']
  const all = (): boolean => true
  let kept: string[] = []
  for (const shown of ['a', 'b', 'c']) kept = keptTabs(kept, shown, tabs, 3, all)
  assert.deepEqual(kept, ['c', 'b', 'a'])
  // Back to one it keeps: it moves to the front, nothing drops.
  kept = keptTabs(kept, 'a', tabs, 3, all)
  assert.deepEqual(kept, ['a', 'c', 'b'])
  // A fourth: the one shown longest ago goes.
  kept = keptTabs(kept, 'd', tabs, 3, all)
  assert.deepEqual(kept, ['d', 'a', 'c'])
  // The same list again when nothing changed, so a render does not make a new one.
  assert.equal(keptTabs(kept, 'd', tabs, 3, all), kept)
})

test('boards, the Forge, drafts and pages count against the cap like sessions', () => {
  const tabs = ['a', 'b', '@board', FORGE, '@draft:x', '@cf:https://wiki.example.com/p']
  const all = (): boolean => true
  let kept: string[] = []
  for (const shown of ['a', '@board', FORGE, 'b']) kept = keptTabs(kept, shown, tabs, 4, all)
  assert.deepEqual(kept, ['b', FORGE, '@board', 'a'])
  // A fifth kind pushes out the one shown longest ago, a session here.
  kept = keptTabs(kept, '@draft:x', tabs, 4, all)
  assert.deepEqual(kept, ['@draft:x', 'b', FORGE, '@board'])
  kept = keptTabs(kept, '@cf:https://wiki.example.com/p', tabs, 4, all)
  assert.deepEqual(kept, ['@cf:https://wiki.example.com/p', '@draft:x', 'b', FORGE])
})

test('a status or name update of a session does not drop its kept view', () => {
  // The predicate runs on every render: a session map that changes (new status, new name) still has the tab.
  const tabs = ['a', 'b', 'c']
  let kept: string[] = []
  for (const shown of ['a', 'b', 'c']) kept = keptTabs(kept, shown, tabs, 5, () => true)
  const before = kept
  for (let i = 0; i < 10; i++) kept = keptTabs(kept, 'c', tabs, 5, (t) => ({ a: { i }, b: { i }, c: { i } })[t as 'a'] != null)
  assert.equal(kept, before)
})

test('closing a tab or losing its session frees its kept view', () => {
  const kept = ['d', 'a', 'c']
  assert.deepEqual(keptTabs(kept, 'd', ['a', 'b', 'd'], 3, () => true), ['d', 'a'])
  assert.deepEqual(keptTabs(kept, 'd', ['a', 'b', 'c', 'd'], 3, (t) => t !== 'a'), ['d', 'c'])
  // An empty pane keeps nothing.
  assert.deepEqual(keptTabs(kept, null, [], 3, () => true), [])
})
