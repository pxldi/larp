// The sidebar's usage row: which limit it shows, its colour step, and the state of an account without numbers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { level, resetText, rowState, tightest, until } from '../src/renderer/src/lib/usage.mts'

const at = (h: number): string => new Date(Date.parse('2026-12-09T10:00:00Z') + h * 3_600_000).toISOString()
const now = Date.parse('2026-12-09T10:00:00Z')

test('the row shows the limit with the highest percentage', () => {
  const w = tightest([
    { label: 'Week', pct: 41, resetsAt: at(90) },
    { label: '5h', pct: 63, resetsAt: at(2) },
    { label: 'Week · Fable', pct: 18, resetsAt: at(90) }
  ])
  assert.equal(w?.label, '5h')
})

test('on a tie the limit that resets first wins, and one without a reset time comes last', () => {
  assert.equal(tightest([{ label: 'Week', pct: 50, resetsAt: at(90) }, { label: '5h', pct: 50, resetsAt: at(2) }])?.label, '5h')
  assert.equal(tightest([{ label: 'Month', pct: 50, resetsAt: null }, { label: 'Week', pct: 50, resetsAt: at(90) }])?.label, 'Week')
  assert.equal(tightest([]), null)
})

test('bars turn to warning at 60% and to danger at 85%', () => {
  assert.deepEqual([0, 59.9, 60, 84.9, 85, 100].map(level), ['ok', 'ok', 'warn', 'warn', 'bad', 'bad'])
})

test('an account without numbers is loading, has a problem, or has no limits', () => {
  const account = { id: 'a', name: 'Work', provider: 'claude' as const }
  assert.equal(rowState({ account, windows: [], problem: null, updatedAt: null }), 'loading')
  assert.equal(rowState({ account, windows: [], problem: 'Sign-in expired', updatedAt: null }), 'problem')
  assert.equal(rowState({ account, windows: [], problem: null, updatedAt: at(0) }), 'empty')
  assert.equal(rowState({ account, windows: [{ label: '5h', pct: 1, resetsAt: null }], problem: 'Sign-in expired', updatedAt: null }), 'numbers')
})

test('reset times read as minutes, hours, or a weekday', () => {
  assert.equal(until(at(0.5), now), '30 min')
  assert.equal(until(at(2.6), now), '2 h 36 min')
  assert.match(until(at(90), now), /^\w{3} \d\d:\d\d$/)
  assert.match(resetText(at(2.6), now), /^Resets in 2 h 36 min, at \d\d:\d\d$/)
  assert.match(resetText(at(90), now), /^Resets \w{3} \d\d:\d\d$/)
  assert.match(resetText(at(-1), now), /^Reset passed \(\w{3} \d\d:\d\d\)$/)
})
