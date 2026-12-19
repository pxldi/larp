// The sidebar's switchable entries (lib/nav.mts): defaults, choices, and what an older profile keeps.
import assert from 'node:assert/strict'
import { test } from 'node:test'

/** A stand-in for localStorage. */
function fakeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size
    }
  }
}

const events = new EventTarget()
Object.assign(globalThis, {
  localStorage: fakeStore(),
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events)
})
const { chosen, migrateNav, NAV_MARK, navItems, navOn, navTabs, resetNav, setNav } = await import('../src/renderer/src/lib/nav.mts')

const byId = () => Object.fromEntries(navItems().map((n) => [n.id, n]))
const shown = (s: ReturnType<typeof fakeStore>, boards: number) =>
  navItems()
    .filter((n) => navOn(n, { boards }, s))
    .map((n) => n.id)

test('a fresh profile: board only with a board set up, ticket off', () => {
  const s = fakeStore()
  migrateNav(s)
  assert.equal(s.getItem(NAV_MARK), 'done')
  assert.deepEqual(shown(s, 0), [])
  assert.deepEqual(shown(s, 1), ['board'])
  // Nothing stored: the board follows the boards until the person chooses.
  assert.equal(s.m.size, 1)
})

test('an older profile keeps every built-in entry it showed', () => {
  const s = fakeStore({ 'board-added': '1' })
  migrateNav(s)
  assert.equal(s.getItem(NAV_MARK), 'done')
  assert.deepEqual(shown(s, 0), ['board', 'ticket'])
})

test('the migration runs once: a fresh profile stays fresh after its first boot writes board-added', () => {
  const s = fakeStore()
  migrateNav(s)
  s.setItem('board-added', '1')
  migrateNav(s)
  assert.equal(s.getItem(NAV_MARK), 'done')
  assert.equal(chosen('ticket', s), undefined)
  // A choice made before is not overwritten by a later migration either.
  const t = fakeStore({ 'board-added': '1', 'pref:nav.board': 'false' })
  migrateNav(t)
  assert.equal(chosen('board', t), false)
  assert.equal(chosen('ticket', t), true)
})

test('a choice is stored, announced, and wins over the default; reset clears every entry', () => {
  const s = globalThis.localStorage as unknown as ReturnType<typeof fakeStore>
  let heard = 0
  const h = () => heard++
  addEventListener('larp:nav', h)
  setNav('board', false)
  assert.equal(heard, 1)
  assert.equal(s.getItem('pref:nav.board'), 'false')
  assert.deepEqual(shown(s, 3), [])
  setNav('ticket', true)
  assert.deepEqual(shown(s, 0), ['ticket'])
  s.setItem('pref:card.cover', 'false')
  resetNav()
  assert.equal(heard, 3)
  assert.deepEqual(shown(s, 1), ['board'])
  // Only the sidebar's entries are reset.
  assert.equal(s.getItem('pref:card.cover'), 'false')
  removeEventListener('larp:nav', h)
})

test('an entry brings its tabs: one per board when there are several', () => {
  const n = byId()
  assert.deepEqual(navTabs(n.board, []), [{ tab: '@board', label: 'Board' }])
  assert.deepEqual(navTabs(n.board, [{ id: 'a', name: 'Team' }]), [{ tab: '@board', label: 'Board' }])
  assert.deepEqual(navTabs(n.board, [{ id: 'a', name: 'Team' }, { id: 'b', name: 'Ops' }]), [
    { tab: '@board', label: 'Team' },
    { tab: '@board:b', label: 'Ops' }
  ])
  assert.deepEqual(navTabs(n.ticket, []), [{ tab: '@ticket', label: 'Ticket' }])
})

test('stored switches for removed entries leave the current sidebar unchanged', () => {
  const s = fakeStore({
    'board-added': '1',
    [NAV_MARK]: 'done',
    'pref:nav.board': 'true',
    'pref:nav.forge': 'true',
    'pref:nav.office': 'true',
    'pref:nav.vault': 'true'
  })
  migrateNav(s)
  assert.deepEqual(navItems().map((n) => n.id), ['board', 'ticket'])
  assert.deepEqual(shown(s, 1), ['board'])
  assert.equal(s.getItem('pref:nav.office'), 'true')
})
