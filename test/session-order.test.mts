// The session list's order: my latest message on top; status changes do not move a row.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareSessions, isOwnMessage, latestOwnMessage } from '../shared/session-order.mts'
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

test('the latest own message wins, an older batch keeps the newer time', () => {
  const items = [user('2026-12-10T10:00:00Z', 'one'), user('2026-12-10T11:00:00Z', 'two'), user('2026-12-10T12:00:00Z', '<task-notification>x')]
  assert.equal(latestOwnMessage(items, null), '2026-12-10T11:00:00Z')
  assert.equal(latestOwnMessage(items, '2026-12-10T13:00:00Z'), '2026-12-10T13:00:00Z')
  assert.equal(latestOwnMessage([], undefined), null)
})

test('latest message first; a status change does not move a row; no message falls back to creation', () => {
  const a = { id: 'a', createdAt: '2026-12-01T00:00:00Z', messagedAt: '2026-12-10T12:00:00Z', statusAt: '2026-12-10T12:01:00Z' }
  const b = { id: 'b', createdAt: '2026-12-09T00:00:00Z', messagedAt: '2026-12-10T09:00:00Z', statusAt: '2026-12-10T12:30:00Z' }
  const c = { id: 'c', createdAt: '2026-12-10T10:00:00Z', messagedAt: null, statusAt: null }
  const order = (by: 'latest' | 'new') => [b, c, a].sort(compareSessions(by, () => 0)).map((s) => s.id)
  assert.deepEqual(order('latest'), ['a', 'c', 'b'])
  assert.deepEqual(order('new'), ['c', 'b', 'a'])
})
