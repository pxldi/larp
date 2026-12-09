// The renderer's UI choices (lib/prefs.ts) with a stand-in localStorage and window events.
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
// A value of the wrong type from an older build or a hand edit.
store.set('pref:card.labels', '"lots"')
const { DEFAULTS, getPref, onPrefs, resetPrefs, sendKey, setPref } = await import('../src/renderer/src/lib/prefs.ts')

test('defaults are what wusel did before; a stored value of the wrong type falls back', () => {
  assert.equal(getPref('ticket.open'), 'popup')
  assert.equal(getPref('card.labels'), DEFAULTS['card.labels'])
  assert.equal(getPref('composer.send'), 'enter')
})

test('a change is stored, announced, and a default leaves no key behind', () => {
  const seen: string[] = []
  const stop = onPrefs((k) => seen.push(k))
  setPref('ticket.open', 'panel')
  assert.equal(getPref('ticket.open'), 'panel')
  assert.equal(store.get('pref:ticket.open'), '"panel"')
  setPref('ticket.open', 'popup')
  assert.equal(store.has('pref:ticket.open'), false)
  stop()
  setPref('card.cover', false)
  assert.deepEqual(seen, ['ticket.open', 'ticket.open'])
  resetPrefs()
  assert.equal(getPref('card.cover'), true)
  assert.equal(store.has('pref:card.cover'), false)
})

test('the send key follows the composer choice', () => {
  const k = (key: string, mods: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}) => ({ key, shiftKey: false, ctrlKey: false, metaKey: false, ...mods })
  assert.equal(sendKey(k('Enter')), true)
  assert.equal(sendKey(k('Enter', { shiftKey: true })), false)
  setPref('composer.send', 'ctrl-enter')
  assert.equal(sendKey(k('Enter')), false)
  assert.equal(sendKey(k('Enter', { ctrlKey: true })), true)
  assert.equal(sendKey(k('Enter', { metaKey: true })), true)
  assert.equal(sendKey(k('a', { ctrlKey: true })), false)
  setPref('composer.send', 'enter')
})
