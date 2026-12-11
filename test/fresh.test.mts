// Which chat rows reveal or fade in: only those that come after the view showed the session's history.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TranscriptItem } from '../shared/protocol.ts'
import type { Task } from '../shared/tasks.mts'
import { chatRows } from '../shared/chat.mts'
import { FreshRows } from '../src/renderer/src/lib/fresh.mts'

let n = 0
const at = '2026-01-01T10:00:00Z'
const user = (text: string): TranscriptItem => ({ k: 'user', id: `u${++n}`, at, text })
const say = (text: string): TranscriptItem => ({ k: 'assistant', id: `m${++n}`, at, text })
const tasks: Task[] = [{ content: 'Fix the limiter', status: 'in_progress' }]
const ids = (items: TranscriptItem[], live?: Task[]): string[] => chatRows(items, live).rows.map((r) => r.id)
const history = [user('one'), say('first answer'), user('two'), say('second answer')]

test('a session with a task list has a plan row before its transcript is loaded', () => {
  assert.deepEqual(
    chatRows([], tasks).rows.map((r) => r.k),
    ['plan']
  )
})

test('the history that comes after a plan-only render shows at once', () => {
  const f = new FreshRows()
  f.update('s1', false, ids([], tasks))
  f.update('s1', true, ids(history, tasks))
  for (const id of ids(history, tasks)) assert.equal(f.fresh(id), false, id)
})

test('a row that comes after the history is fresh', () => {
  const f = new FreshRows()
  f.update('s1', true, ids(history, tasks))
  const three = user('three')
  const next = [...history, three, say('third answer')]
  f.update('s1', true, ids(next, tasks))
  // The live plan moves to the new turn, so it comes in again under that turn's id.
  assert.deepEqual(ids(next, tasks).filter((id) => f.fresh(id)), [...next.slice(-2).map((it) => it.id), `plan-${three.id}`])
})

test('another session in the same view starts again from its own history', () => {
  const f = new FreshRows()
  f.update('s1', true, ids(history))
  const other = [user('elsewhere'), say('an old answer')]
  f.update('s2', false, [])
  f.update('s2', true, ids(other))
  for (const id of ids(other)) assert.equal(f.fresh(id), false, id)
})

test('a view that opens on a loaded session shows everything at once', () => {
  const f = new FreshRows()
  f.update('s1', true, ids(history, tasks))
  assert.equal(ids(history, tasks).some((id) => f.fresh(id)), false)
})

test('nothing is fresh before the history has come in', () => {
  const f = new FreshRows()
  f.update('s1', false, ids([], tasks))
  assert.equal(ids([], tasks).some((id) => f.fresh(id)), false)
})

test('rows that came while the view was hidden show at once when it shows again', () => {
  const f = new FreshRows()
  f.update('s1', true, ids(history))
  const later = [...history, user('three'), say('third answer')]
  f.update('s1', true, ids(later))
  f.settle(ids(later))
  for (const id of ids(later)) assert.equal(f.fresh(id), false, id)
  // What comes after that is new again.
  const more = [...later, say('fourth answer')]
  f.update('s1', true, ids(more))
  assert.equal(f.fresh(ids(more).at(-1)!), true)
})

test('a row that takes the place of my sent message is seen; a row shown again after it was folded is new', () => {
  const f = new FreshRows()
  f.update('s', true, ['u1', 't1'])
  f.update('s', true, ['u1', 't1', 'u2'])
  assert.equal(f.fresh('u2'), true)
  f.seen('u2')
  assert.equal(f.fresh('u2'), false)
  f.renew('t1')
  assert.equal(f.fresh('t1'), true)
})

test('seen and renew do nothing before the history is in', () => {
  const f = new FreshRows()
  f.update('s', false, [])
  f.seen('u1')
  f.renew('u1')
  f.update('s', true, ['u1'])
  assert.equal(f.fresh('u1'), false)
})
