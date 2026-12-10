// Zen mode: the pref and its toggle (lib/prefs.ts), and the helpers in lib/zen.mts.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const store = new Map<string, string>()
const target = new EventTarget()
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k)
  },
  addEventListener: target.addEventListener.bind(target),
  removeEventListener: target.removeEventListener.bind(target),
  dispatchEvent: target.dispatchEvent.bind(target)
})
const { getPref, onPrefs, resetPrefs, setPref, toggleZen } = await import('../src/renderer/src/lib/prefs.ts')
const { ACTED_MS, actedWithin, isZenKey, layoutTransition, markInput, resetInput, ZEN_DOT } = await import('../src/renderer/src/lib/zen.mts')
const { DOT } = await import('../src/renderer/src/lib/status.mts')

test('zen is off by default and leaves no key behind', () => {
  assert.equal(getPref('zen'), false)
  assert.equal(store.has('pref:zen'), false)
})

test('the toggle flips zen, stores it for the next start and announces it', () => {
  const seen: string[] = []
  const stop = onPrefs((k) => seen.push(k))
  assert.equal(toggleZen(), true)
  assert.equal(getPref('zen'), true)
  // theme-boot.ts reads this exact value before React starts.
  assert.equal(store.get('pref:zen'), 'true')
  assert.equal(toggleZen(), false)
  assert.equal(store.has('pref:zen'), false)
  stop()
  assert.deepEqual(seen, ['zen', 'zen'])
})

test('Reset the look turns zen off', () => {
  setPref('zen', true)
  resetPrefs()
  assert.equal(getPref('zen'), false)
})

test('Ctrl+. and nothing else is the zen key', () => {
  const k = (key: string, m: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
    key,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...m
  })
  assert.equal(isZenKey(k('.', { ctrlKey: true })), true)
  assert.equal(isZenKey(k('.')), false)
  assert.equal(isZenKey(k('.', { ctrlKey: true, shiftKey: true })), false)
  assert.equal(isZenKey(k('.', { ctrlKey: true, altKey: true })), false)
  assert.equal(isZenKey(k(',', { ctrlKey: true })), false)
})

test('zen dots: waiting is a filled text-coloured dot, working a filled grey one, the rest rings; none move', () => {
  for (const g of ['attention', 'waiting'] as const) {
    assert.equal(ZEN_DOT[g].hollow, false)
    assert.equal(ZEN_DOT[g].colour, 'var(--text)')
  }
  assert.equal(ZEN_DOT.working.hollow, false)
  assert.notEqual(ZEN_DOT.working.colour, ZEN_DOT.waiting.colour)
  assert.equal(ZEN_DOT.held.hollow, true)
  assert.equal(ZEN_DOT.stopped.hollow, true)
  assert.equal(ZEN_DOT.stopped.dashed, DOT.stopped.dashed)
  for (const d of Object.values(ZEN_DOT)) {
    assert.equal(d.motion, 'none')
    assert.doesNotMatch(d.colour, /--(ok|warn|bad|accent)\b/)
  }
  // Every state has a zen look.
  assert.deepEqual(Object.keys(ZEN_DOT).sort(), Object.keys(DOT).sort())
})

test('a press counts as my action for a moment; typing in a field does not, Enter there does', () => {
  resetInput()
  assert.equal(actedWithin(1000), false)
  markInput(1000, { type: 'pointerdown' })
  assert.equal(actedWithin(1000 + ACTED_MS), true)
  assert.equal(actedWithin(1001 + ACTED_MS), false)
  resetInput()
  markInput(5000, { type: 'keydown', key: 'a', target: { tagName: 'TEXTAREA' } })
  assert.equal(actedWithin(5000), false)
  markInput(5000, { type: 'keydown', key: 'a', target: { isContentEditable: true } })
  assert.equal(actedWithin(5000), false)
  markInput(5000, { type: 'keydown', key: 'Enter', target: { tagName: 'TEXTAREA' } })
  assert.equal(actedWithin(5000), true)
  resetInput()
  markInput(9000, { type: 'keydown', key: 'ArrowDown', target: { tagName: 'BUTTON' } })
  assert.equal(actedWithin(9100), true)
})

test('zen: a row jumps to its new place unless I just acted; off zen the transition is untouched', () => {
  resetInput()
  const spring = { type: 'spring', stiffness: 560 } as const
  assert.equal(layoutTransition(false, spring, 1000), spring)
  assert.equal(layoutTransition(false, undefined, 1000), undefined)
  assert.deepEqual(layoutTransition(true, spring, 1000), { ...spring, layout: { duration: 0 } })
  assert.deepEqual(layoutTransition(true, undefined, 1000), { layout: { duration: 0 } })
  markInput(2000, { type: 'pointerdown' })
  assert.equal(layoutTransition(true, spring, 2000 + ACTED_MS), spring)
  assert.deepEqual(layoutTransition(true, spring, 2001 + ACTED_MS), { ...spring, layout: { duration: 0 } })
  resetInput()
})
