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
const { adoptPanels, BUILTIN, chosen, migrateNav, NAV_MARK, navExists, navItems, navOn, navTabs, resetNav, setNav } = await import('../src/renderer/src/lib/nav.mts')

const Icon = () => null
const funk = { id: 'funk', label: 'Funk', Icon }
const quiet = { id: 'quiet', label: 'Quiet', Icon, text: 'Off unless asked for.', nav: false }
const byId = (panels: Parameters<typeof navItems>[0] = []) => Object.fromEntries(navItems(panels).map((n) => [n.id, n]))
const shown = (s: ReturnType<typeof fakeStore>, boards: number, panels: Parameters<typeof navItems>[0] = []) =>
  navItems(panels)
    .filter((n) => navOn(n, { boards }, s))
    .map((n) => n.id)

test('a fresh profile: board only with a board set up, ticket off, office on, extensions as they declare', () => {
  const s = fakeStore()
  migrateNav(s)
  assert.equal(s.getItem(NAV_MARK), 'done')
  assert.deepEqual(shown(s, 0), ['office'])
  assert.deepEqual(shown(s, 1), ['board', 'office'])
  assert.deepEqual(shown(s, 2, [funk, quiet]), ['board', 'office', 'funk'])
  // Nothing stored: the board follows the boards until the person chooses.
  assert.equal(s.m.size, 1)
  // Adopting panels does nothing on a fresh profile.
  adoptPanels(['quiet'], s)
  assert.equal(chosen('quiet', s), undefined)
})

test('an older profile keeps every entry it showed, extension panels included', () => {
  const s = fakeStore({ 'board-added': '1' })
  migrateNav(s)
  assert.equal(s.getItem(NAV_MARK), 'legacy')
  assert.deepEqual(shown(s, 0), BUILTIN.filter((b) => !b.late).map((b) => b.id))
  // Main lists the running extensions at boot; a panel that declares itself off for fresh installs still stays.
  adoptPanels(['funk', 'quiet'], s)
  assert.equal(s.getItem(NAV_MARK), 'done')
  assert.deepEqual(shown(s, 0, [funk, quiet]), ['board', 'ticket', 'office', 'funk', 'quiet'])
  // A panel that arrives later gets its declared default.
  const later = { id: 'later', label: 'Later', Icon, nav: false }
  adoptPanels(['later'], s)
  assert.equal(navOn(byId([later]).later, { boards: 0 }, s), false)
})

test('the migration runs once: a fresh profile stays fresh after its first boot writes board-added', () => {
  const s = fakeStore()
  migrateNav(s)
  s.setItem('board-added', '1')
  migrateNav(s)
  assert.equal(s.getItem(NAV_MARK), 'done')
  assert.equal(chosen('ticket', s), undefined)
  // A choice made before is not overwritten by a later migration either.
  const t = fakeStore({ 'board-added': '1', 'pref:nav.office': 'false' })
  migrateNav(t)
  assert.equal(chosen('office', t), false)
  assert.equal(chosen('ticket', t), true)
})

test('a choice is stored, announced, and wins over the default; reset clears every entry', () => {
  const s = globalThis.localStorage as unknown as ReturnType<typeof fakeStore>
  let heard = 0
  const h = () => heard++
  addEventListener('larp:nav', h)
  setNav('board', false)
  setNav('office', false)
  setNav('funk', false)
  assert.equal(heard, 3)
  assert.equal(s.getItem('pref:nav.board'), 'false')
  assert.deepEqual(shown(s, 3, [funk]), [])
  setNav('ticket', true)
  assert.deepEqual(shown(s, 0, [funk]), ['ticket'])
  s.setItem('pref:card.cover', 'false')
  resetNav()
  assert.equal(heard, 5)
  assert.deepEqual(shown(s, 1, [funk]), ['board', 'office', 'funk'])
  // Only the sidebar's entries are reset.
  assert.equal(s.getItem('pref:card.cover'), 'false')
  removeEventListener('larp:nav', h)
})

test('an entry brings its tabs: one per board when there are several', () => {
  const n = byId([funk])
  assert.deepEqual(navTabs(n.board, []), [{ tab: '@board', label: 'Board' }])
  assert.deepEqual(navTabs(n.board, [{ id: 'a', name: 'Team' }]), [{ tab: '@board', label: 'Board' }])
  assert.deepEqual(navTabs(n.board, [{ id: 'a', name: 'Team' }, { id: 'b', name: 'Ops' }]), [
    { tab: '@board', label: 'Team' },
    { tab: '@board:b', label: 'Ops' }
  ])
  assert.deepEqual(navTabs(n.ticket, []), [{ tab: '@ticket', label: 'Ticket' }])
  assert.deepEqual(navTabs(n.office, []), [{ tab: '@office', label: 'Office' }])
  assert.deepEqual(navTabs(n.funk, []), [{ tab: '@funk', label: 'Funk' }])
  // An extension without its own line gets a plain one.
  assert.equal(n.funk.text, 'The Funk panel.')
})

test('Forge came after the switches: off on a fresh profile and on an older one, until chosen', () => {
  const fresh = fakeStore()
  migrateNav(fresh)
  const old = fakeStore({ 'board-added': '1' })
  migrateNav(old)
  for (const s of [fresh, old]) {
    assert.equal(navOn(byId().forge, { boards: 1 }, s), false)
    assert.equal(chosen('forge', s), undefined)
  }
  setNav('forge', true, old)
  assert.equal(navOn(byId().forge, { boards: 1 }, old), true)
  assert.deepEqual(navTabs(byId().forge, []), [{ tab: '@forge', label: 'Forge' }])
})

test('web apps: an entry each after the panels, off until switched on, also on an older profile', async () => {
  const { PRESETS } = await import('../shared/webapps.mts')
  const { appNav, appNavId } = await import('../src/renderer/src/lib/webapp-nav.mts')
  const { appTab, isAppTab, isExtTab } = await import('../src/renderer/src/lib/layout.ts')
  const apps = appNav([...PRESETS, { ...PRESETS[0], id: 'cal', name: 'Calendar', url: 'https://calendar.example.com/', preset: false, group: null }])
  assert.deepEqual(
    navItems([funk], apps).map((n) => n.id),
    ['board', 'ticket', 'office', 'forge', 'vault', 'funk', 'app:outlook-mail', 'app:outlook-calendar', 'app:teams', 'app:cal']
  )
  const n = Object.fromEntries(navItems([], apps).map((x) => [x.id, x]))
  assert.equal(n['app:teams'].label, 'Teams')
  assert.equal(n['app:outlook-mail'].text, 'outlook.office.com/mail')
  assert.equal(n['app:cal'].text, 'calendar.example.com')
  // Fresh profile and an older one alike: no web app shows until chosen.
  const fresh = fakeStore()
  migrateNav(fresh)
  assert.deepEqual(shown(fresh, 1, []).length, 2)
  assert.ok(navItems([], apps).every((x) => !x.id.startsWith('app:') || !navOn(x, { boards: 1 }, fresh)))
  const old = fakeStore({ 'board-added': '1' })
  migrateNav(old)
  adoptPanels(['funk'], old)
  assert.ok(navItems([], apps).every((x) => !x.id.startsWith('app:') || !navOn(x, { boards: 0 }, old)))
  setNav(appNavId('teams'), true, old)
  assert.equal(navOn(n['app:teams'], { boards: 0 }, old), true)
  // Its tab is `@app:<id>`, which a boot never takes for a stopped extension's tab.
  assert.deepEqual(navTabs(n['app:teams'], []), [{ tab: '@app:teams', label: 'Teams' }])
  assert.equal(appTab('teams'), '@app:teams')
  assert.ok(isAppTab('@app:teams'))
  assert.ok(!isExtTab('@app:teams'))
  assert.ok(isExtTab('@funk'))
})

test('the vault entry exists only with a vault folder; then it is on until switched off', () => {
  const fresh = fakeStore()
  migrateNav(fresh)
  const old = fakeStore({ 'board-added': '1' })
  migrateNav(old)
  const v = byId().vault
  for (const s of [fresh, old]) {
    assert.equal(navOn(v, { boards: 1 }, s), false)
    assert.equal(navOn(v, { boards: 1, vault: false }, s), false)
    assert.equal(navOn(v, { boards: 0, vault: true }, s), true)
    // The migration of an older profile stores nothing for it.
    assert.equal(chosen('vault', s), undefined)
  }
  // A stored "on" does not bring the entry back without a vault.
  setNav('vault', true, fresh)
  assert.equal(navOn(v, { boards: 0 }, fresh), false)
  setNav('vault', false, fresh)
  assert.equal(navOn(v, { boards: 0, vault: true }, fresh), false)
  // The palette and the switches in Settings ask navExists alone.
  assert.equal(navExists(v, {}), false)
  assert.equal(navExists(v, { vault: true }), true)
  assert.ok(navItems([funk]).filter((n) => n.id !== 'vault').every((n) => navExists(n, {})))
  assert.deepEqual(navTabs(v, []), [{ tab: '@vault', label: 'Vault' }])
})
