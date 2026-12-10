// The session list's order: my latest message or finished turn on top; other status changes do not move a row.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareSessions, holdOrder, isOwnMessage, latestActivity } from '../shared/session-order.mts'
import { NOTE_PREFIX } from '../shared/subsessions.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

const user = (at: string, text: string, queued = false): TranscriptItem => ({ k: 'user', id: at, at, text, ...(queued ? { queued } : {}) })

test('only messages I wrote count', () => {
  assert.equal(isOwnMessage(user('2026-12-10T10:00:00Z', 'fix the build')), true)
  assert.equal(isOwnMessage(user('2026-12-10T10:00:00Z', 'and the tests', true)), true)
  assert.equal(isOwnMessage(user('2026-12-10T10:00:00Z', '<task-notification>\n<task-id>b1</task-id>\n</task-notification>')), false)
  assert.equal(isOwnMessage(user('2026-12-10T10:00:00Z', `${NOTE_PREFIX}ACME-1 ended its turn.`)), false)
  assert.equal(isOwnMessage({ k: 'assistant', id: 'a', at: '2026-12-10T10:00:00Z', text: 'done' } as TranscriptItem), false)
})

test('my latest message or the latest turn end wins; tool calls and notifications do not count', () => {
  const items: TranscriptItem[] = [
    user('2026-12-10T10:00:00Z', 'one'),
    { k: 'turn', id: 't', at: '2026-12-10T10:05:00Z', ms: 300_000 },
    { k: 'tool', id: 'c', at: '2026-12-10T10:06:00Z', name: 'Bash', tool: 'Bash', summary: '', args: {} },
    user('2026-12-10T12:00:00Z', '<task-notification>x')
  ]
  assert.equal(latestActivity(items, null), '2026-12-10T10:05:00Z')
  assert.equal(latestActivity(items.slice(0, 1), null), '2026-12-10T10:00:00Z')
  assert.equal(latestActivity(items, '2026-12-10T13:00:00Z'), '2026-12-10T13:00:00Z')
  assert.equal(latestActivity([], undefined), null)
})

test('latest activity first; a status change does not move a row; no message falls back to creation', () => {
  const a = { id: 'a', createdAt: '2026-12-01T00:00:00Z', activeAt: '2026-12-10T12:00:00Z', statusAt: '2026-12-10T12:01:00Z' }
  const b = { id: 'b', createdAt: '2026-12-09T00:00:00Z', activeAt: '2026-12-10T09:00:00Z', statusAt: '2026-12-10T12:30:00Z' }
  const c = { id: 'c', createdAt: '2026-12-10T10:00:00Z', activeAt: null, statusAt: null }
  const order = (by: 'latest' | 'new') => [b, c, a].sort(compareSessions(by, () => 0)).map((s) => s.id)
  assert.deepEqual(order('latest'), ['a', 'c', 'b'])
  assert.deepEqual(order('new'), ['c', 'b', 'a'])
})

test('a held order keeps rows in place; new sessions go on top, removed ones drop out', () => {
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id)
  const live = [{ id: 'c' }, { id: 'n' }, { id: 'a' }, { id: 'b' }]
  assert.deepEqual(ids(holdOrder(live, null)), ['c', 'n', 'a', 'b'])
  // Held as a, b, c, x: c finished a turn and n is new; x was removed.
  assert.deepEqual(ids(holdOrder(live, ['a', 'b', 'c', 'x'])), ['n', 'a', 'b', 'c'])
})
