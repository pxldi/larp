import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import { agentsByTicket, agentsOnCards } from '../src/renderer/src/board/agents.mts'

const session = (id: string, key: string | undefined, extra: Partial<Session> = {}): Session =>
  ({ id, name: id, key, dir: '/x', running: true, status: 'waiting', createdAt: '2026-01-01T00:00:00Z', ...extra }) as Session
const ids = (list: Session[] | undefined): string[] | undefined => list?.map((s) => s.id)

test('an archived session does not count on its ticket', () => {
  const m = agentsByTicket([session('live', 'ACME-1'), session('old', 'ACME-1', { archived: true, running: false })])
  assert.deepEqual(ids(m['ACME-1']), ['live'])
})

test('a ticket with only archived sessions has no entry', () => {
  const m = agentsByTicket([session('old', 'ACME-2', { archived: true, running: false })])
  assert.equal(m['ACME-2'], undefined)
  assert.deepEqual(Object.keys(m), [])
})

test('sessions without a key are left out, the rest sorted by urgency', () => {
  const m = agentsByTicket([
    session('stopped', 'ACME-3', { running: false }),
    session('working', 'ACME-3', { status: 'working' }),
    session('attention', 'ACME-3', { status: 'attention' }),
    session('free', undefined)
  ])
  assert.deepEqual(ids(m['ACME-3']), ['attention', 'working', 'stopped'])
})

test("a sub-task's live sessions show on its parent's card, its archived ones do not", () => {
  const byKey = agentsByTicket([
    session('parent', 'ACME-10'),
    session('sub-live', 'ACME-11', { status: 'attention' }),
    session('sub-old', 'ACME-12', { archived: true, running: false })
  ])
  const parents: Record<string, string> = { 'ACME-11': 'ACME-10', 'ACME-12': 'ACME-10' }
  const cards = agentsOnCards(byKey, (k) => parents[k])
  assert.deepEqual(ids(cards['ACME-10']), ['sub-live', 'parent'])
  assert.equal(cards['ACME-11'], undefined)
  assert.equal(cards['ACME-12'], undefined)
})
