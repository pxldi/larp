// The task list rebuilt from transcripts and the task hook's lines (test/fixtures/tasks/*.jsonl), as the daemon and the app see it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { TranscriptItem } from '../shared/protocol.ts'
import { hookItems, TaskList, tasksOf } from '../shared/tasks.mts'
import { parse } from '../daemon/transcript.mts'

const lines = (name: string): string[] =>
  readFileSync(new URL(`fixtures/tasks/${name}.jsonl`, import.meta.url), 'utf8').split('\n').filter(Boolean)
const items = (ls: string[]): TranscriptItem[] => ls.flatMap((l) => parse(JSON.parse(l)))
const load = (name: string): TranscriptItem[] => items(lines(name))
const view = (name: string) => tasksOf(load(name))?.map((t) => `${t.status}: ${t.content}`)

test('create: the whole plan, nothing started', () => {
  assert.deepEqual(view('create'), ['pending: Read the settings page', 'pending: Add the toggle', 'pending: Run the tests'])
  assert.deepEqual(new TaskList().add(load('create')).step(), { text: null, done: 0, total: 3 })
})

test('create: the result carries the task id', () => {
  const r = load('create').find((x) => x.k === 'result')
  assert.equal(r?.k === 'result' && r.taskId, '1')
})

test('update: status, a new subject, a deleted step', () => {
  assert.deepEqual(view('update'), ['completed: Find the callers', 'in_progress: Rename the loader', 'pending: Update the README'])
  // No activeForm on the active step: its subject stands in.
  assert.deepEqual(new TaskList().add(load('update')).step(), { text: 'Rename the loader', done: 1, total: 3 })
})

test('out of order: results in another order, an update before its create result, a failed create', () => {
  assert.deepEqual(view('out-of-order'), [
    'in_progress: Write the workflow',
    'pending: Add the changelog config',
    'pending: Tag a test release'
  ])
  assert.equal(new TaskList().add(load('out-of-order')).step()?.text, 'Writing the workflow')
})

test('out of order: a record with two results names no single task id', () => {
  const ids = load('out-of-order').flatMap((x) => (x.k === 'result' && x.taskId ? [x.taskId] : []))
  assert.deepEqual(ids, ['2'])
})

test('resumed mid-list: records written again count once, the list goes on', () => {
  assert.deepEqual(view('resumed'), [
    'completed: Install the runner',
    'completed: Port the unit tests',
    'in_progress: Port the integration tests'
  ])
  assert.deepEqual(new TaskList().add(load('resumed')).step(), { text: 'Porting the integration tests', done: 2, total: 3 })
})

test('resumed mid-list: read in batches at any line, as a follower does, the list is the same', () => {
  const ls = lines('resumed')
  const whole = new TaskList().add(items(ls)).tasks()
  for (let cut = 1; cut < ls.length; cut++) {
    const t = new TaskList().add(items(ls.slice(0, cut))).add(items(ls.slice(cut)))
    assert.deepEqual(t.tasks(), whole, `cut at line ${cut}`)
  }
})

test('a new plan after a finished one starts a new list', () => {
  assert.deepEqual(view('next-plan'), ['in_progress: Bump the version', 'pending: Tag the release'])
})

test('all done: no active step', () => {
  const ls = lines('resumed')
  const done = JSON.stringify({
    type: 'assistant',
    uuid: 'a-done',
    message: { model: 'claude-test', content: [{ type: 'tool_use', id: 'toolu_done', name: 'TaskUpdate', input: { taskId: '3', status: 'completed' } }] }
  })
  assert.deepEqual(new TaskList().add(items([...ls, done])).step(), { text: null, done: 3, total: 3 })
})

test('TodoWrite: older transcripts still show their list', () => {
  assert.deepEqual(view('todowrite'), ['completed: Reproduce the failure', 'in_progress: Fix the race', 'pending: Run it 50 times'])
  assert.equal(new TaskList().add(load('todowrite')).step()?.text, 'Fixing the race')
})

test('no list: a transcript without one', () => {
  assert.equal(tasksOf([]), null)
  assert.equal(new TaskList().step(), null)
})

// The PostToolUse hook's lines (hooked.hook.jsonl) and the transcript of the same turn (hooked.jsonl).
const hook = (): TranscriptItem[] => lines('hooked.hook').flatMap(hookItems)
const live = ['completed: Write the parser', 'in_progress: Write the tests']

test('hook: the list is live before the transcript has the turn', () => {
  assert.deepEqual(tasksOf(hook())?.map((t) => `${t.status}: ${t.content}`), live)
  assert.equal(new TaskList().add(hook()).step()?.text, 'Writing the tests')
})

test('hook, then the transcript of the same calls: each step once', () => {
  const t = new TaskList().add(hook()).add(load('hooked'))
  assert.deepEqual(t.tasks()?.map((x) => `${x.status}: ${x.content}`), live)
})

test('resumed mid-turn: the transcript lacks the tail, the hook file has it', () => {
  // The process ended before Claude Code wrote the last calls to the transcript.
  const history = items(lines('hooked').slice(0, 7))
  const t = new TaskList().add(history).add(hook())
  assert.deepEqual(t.tasks()?.map((x) => `${x.status}: ${x.content}`), live)
})

test('hook: a line that is not a payload is skipped', () => {
  assert.deepEqual(hookItems('{"tool_name":"TaskCreate"}'), [])
  assert.deepEqual(hookItems('not json'), [])
})
