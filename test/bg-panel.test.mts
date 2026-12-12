// The Background tasks panel: which calls run and which finished, how long they took, how they ended, and a
// subagent's own calls.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentSteps, bgItems, clock, elapsed, groupBg, notice, outcome, stepsLine } from '../shared/bg-panel.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const at = (minAgo: number): string => new Date(NOW - minAgo * 60_000).toISOString()

const bash = (id: string, minAgo: number, args: Record<string, unknown>): TranscriptItem => ({
  k: 'tool',
  id,
  at: at(minAgo),
  name: 'Bash',
  tool: 'Bash',
  summary: String(args.command ?? ''),
  args: { run_in_background: true, ...args }
})
const launched = (id: string, task: string, minAgo: number): TranscriptItem => ({
  k: 'result',
  id,
  at: at(minAgo),
  ok: true,
  text: `Command running in background with ID: ${task}. Output is being written to: /tmp/x/tasks/${task}.output`
})
const note = (task: string, use: string, minAgo: number, status: string, summary: string, result?: string): TranscriptItem => ({
  k: 'user',
  id: `n-${task}`,
  at: at(minAgo),
  text:
    `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${use}</tool-use-id>\n<output-file>/tmp/x/tasks/${task}.output</output-file>\n` +
    `<status>${status}</status>\n<summary>${summary}</summary>\n${result ? `<result>${result}</result>\n` : ''}</task-notification>`
})
const agent = (id: string, o: Partial<Extract<TranscriptItem, { k: 'agent' }>>): TranscriptItem => ({
  k: 'agent',
  id,
  at: at(0),
  agentId: `a-${id}`,
  toolUseId: id,
  type: 'general-purpose',
  model: null,
  description: 'Look into it',
  background: true,
  finished: false,
  tools: 0,
  last: null,
  startedAt: at(5),
  lastAt: at(1),
  ...o
})

const items: TranscriptItem[] = [
  bash('t1', 30, { command: 'npm run dev', description: 'Start the dev server' }),
  launched('t1', 'b1', 30),
  bash('t2', 20, { command: 'npm test' }),
  launched('t2', 'b2', 20),
  note('b2', 't2', 18, 'completed', 'Background command "npm test" completed (exit code 0)'),
  bash('t3', 15, { command: 'npm run lint', description: 'Lint' }),
  launched('t3', 'b3', 15),
  note('b3', 't3', 14, 'failed', 'Background command "Lint" failed with exit code 2'),
  bash('t4', 10, { command: 'cd /x && make watch' }),
  launched('t4', 'b4', 10),
  note('b4', 't4', 4, 'killed', 'Background command "make watch" was stopped'),
  agent('t5', { finished: false, tools: 3, startedAt: at(6) }),
  agent('t6', { finished: true, description: 'Read the docs', startedAt: at(12), lastAt: at(9) }),
  note('a-t6', 't6', 9, 'completed', 'Agent "Read the docs" completed', 'Found the setting.')
]

test('a notification reads its fields, exit code included', () => {
  const n = notice((items[4] as { text: string }).text, at(18))
  assert.deepEqual(n && { task: n.task, use: n.use, status: n.status, exit: n.exit }, { task: 'b2', use: 't2', status: 'completed', exit: 0 })
  assert.equal(notice('just text', at(0)), null)
  // Text before the block, as a queued message can carry it.
  const late = notice(`Earlier note.\n\n${(items[7] as { text: string }).text}`, at(14))
  assert.deepEqual(late && [late.task, late.status, late.exit], ['b3', 'failed', 2])
  assert.equal(outcome({ status: 'completed', exit: 0 }), 'ok')
  assert.equal(outcome({ status: 'completed', exit: 1 }), 'failed')
  assert.equal(outcome({ status: 'failed', exit: null }), 'failed')
  assert.equal(outcome({ status: 'killed', exit: null }), 'stopped')
})

test('running and finished, with their outcome and order', () => {
  const g = groupBg(bgItems(items, NOW))
  assert.deepEqual(
    g.running.map((b) => [b.id, b.kind, b.title]),
    [
      ['t1', 'command', 'Start the dev server'],
      ['t5', 'agent', 'Look into it']
    ]
  )
  // Latest end first.
  assert.deepEqual(
    g.finished.map((b) => [b.id, b.status, b.title]),
    [
      ['t4', 'stopped', 'make watch'],
      ['t6', 'ok', 'Read the docs'],
      ['t3', 'failed', 'Lint'],
      ['t2', 'ok', 'npm test']
    ]
  )
  assert.equal(g.failed, 1)
  assert.equal(g.finished.find((b) => b.id === 't3')?.exit, 2)
  assert.equal(g.finished.find((b) => b.id === 't6')?.result, 'Found the setting.')
  assert.equal(g.running[0].task, 'b1')
  assert.equal(g.running[1].task, 'a-t5')
})

test('clearing hides finished items only', () => {
  const g = groupBg(bgItems(items, NOW), new Set(['t2', 't3', 't1']))
  assert.deepEqual(g.running.map((b) => b.id), ['t1', 't5'])
  assert.deepEqual(g.finished.map((b) => b.id), ['t4', 't6'])
  assert.equal(g.failed, 0)
})

test('durations: live up to now, finished from start to the notification', () => {
  const list = bgItems(items, NOW)
  const by = (id: string) => list.find((b) => b.id === id)!
  assert.equal(elapsed(by('t1'), NOW), 30 * 60_000)
  assert.equal(elapsed(by('t2'), NOW), 2 * 60_000)
  assert.equal(elapsed(by('t4'), NOW), 6 * 60_000)
  // A subagent from its first to its last record.
  assert.equal(elapsed(by('t6'), NOW), 3 * 60_000)
  assert.equal(elapsed({ startedAt: null, endedAt: null, status: 'ok' }, NOW), null)
  assert.equal(clock(8_400), '8s')
  assert.equal(clock(245_000), '4m 05s')
  assert.equal(clock(2 * 3_600_000 + 3 * 60_000), '2h 03m')
})

test('a command older than 12 hours without a report counts as stopped, with no duration', () => {
  const old = [bash('o1', 13 * 60, { command: 'sleep 1d' }), launched('o1', 'bo', 13 * 60)]
  const [b] = bgItems(old, NOW)
  assert.equal(b.status, 'stopped')
  assert.equal(elapsed(b, NOW), null)
  assert.equal(groupBg([b]).failed, 0)
})

test('a foreground subagent whose call failed is failed; its launch receipt is not its end', () => {
  const fg: TranscriptItem[] = [
    agent('f1', { background: false, finished: true }),
    { k: 'result', id: 'f1', at: at(1), ok: false, text: 'Agent crashed' },
    agent('f2', { finished: true }),
    { k: 'result', id: 'f2', at: at(4), ok: true, text: 'Async agent launched successfully.\nagentId: a-f2' }
  ]
  const list = bgItems(fg, NOW)
  assert.equal(list.find((b) => b.id === 'f1')?.status, 'failed')
  assert.equal(list.find((b) => b.id === 'f2')?.status, 'ok')
  assert.equal(list.find((b) => b.id === 'f2')?.result, null)
})

test("a subagent's calls in plain words, with the running one and its todos", () => {
  const own: TranscriptItem[] = [
    { k: 'tool', id: 'c1', at: at(3), name: 'Read', tool: 'Read', summary: 'src/app.ts', args: { file_path: '/x/src/app.ts' } },
    { k: 'result', id: 'c1', at: at(3), ok: true, text: '' },
    { k: 'tool', id: 'c2', at: at(2), name: 'Bash', tool: 'Bash', summary: 'false', args: { command: 'false' } },
    { k: 'result', id: 'c2', at: at(2), ok: false, text: 'exit 1' },
    { k: 'tool', id: 'c3', at: at(1), name: 'Grep', tool: 'Grep', summary: 'TODO', args: { pattern: 'TODO' } },
    {
      k: 'tool',
      id: 'c4',
      at: at(1),
      name: 'TodoWrite',
      tool: 'TodoWrite',
      summary: '',
      args: { todos: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }] }
    },
    { k: 'result', id: 'c4', at: at(1), ok: true, text: '' }
  ]
  const { steps, todos } = agentSteps(own)
  assert.deepEqual(
    steps.map((s) => [s.text, s.sub, s.status]),
    [
      ['Read', 'src/app.ts', 'ok'],
      ['Ran', 'false', 'failed'],
      ['Searching for', 'TODO', 'running'],
      ['Updated the task list', null, 'ok']
    ]
  )
  assert.equal(todos?.length, 2)
  assert.equal(stepsLine(steps, todos), '4 tool calls, 1 running · 1 of 2 todos done')
  assert.equal(stepsLine([], null), 'No tool calls yet')
})

test('a notification with text before it still ends its command', () => {
  const late = items.map((it) => (it.k === 'user' && it.id === 'n-b3' ? { ...it, text: `Done meanwhile.\n${it.text}` } : it))
  const b = bgItems(late, NOW).find((x) => x.id === 't3')
  assert.deepEqual(b && [b.status, b.exit, elapsed(b, NOW)], ['failed', 2, 60_000])
})

const waits = (id: string, use: string, minAgo: number): TranscriptItem =>
  note(`a-${id}`, use, minAgo, 'completed', 'Agent "Build it" is waiting on its own background work', 'This agent has not reported yet.')
const reports = (id: string, use: string, minAgo: number, status = 'completed'): TranscriptItem =>
  note(`a-${id}`, use, minAgo, status, 'Agent "Build it" finished', 'Built.')
const row = (...list: TranscriptItem[]) => bgItems(list, NOW)[0]

test('an agent that waits on its own background work still runs until it reports', () => {
  const done = agent('w', { finished: true, startedAt: at(30), lastAt: at(20) })
  const waiting = row(done, waits('w', 'w', 20))
  assert.equal(waiting.status, 'running')
  assert.equal(waiting.endedAt, null)
  // Wait, resumed, finished, waits again, finished; later notes can carry another call's tool use id.
  assert.equal(row(done, waits('w', 'w', 20), reports('w', 'other', 15)).status, 'ok')
  assert.equal(row(done, waits('w', 'w', 20), reports('w', 'other', 15), waits('w', 'other', 14)).status, 'running')
  assert.equal(row(done, waits('w', 'w', 20), reports('w', 'other', 15), waits('w', 'other', 14), reports('w', 'w', 3)).status, 'ok')
})

test('a waiting agent that was stopped, interrupted or forgotten no longer runs', () => {
  const done = agent('w', { finished: true, startedAt: at(30), lastAt: at(20) })
  const stop = (args: Record<string, unknown>): TranscriptItem[] => [
    { ...bash('s', 5, {}), tool: 'TaskStop', name: 'TaskStop', args } as TranscriptItem,
    { k: 'result', id: 's', at: at(5), ok: true, text: 'Successfully stopped task: a-w (Build it)' } as TranscriptItem
  ]
  assert.equal(row(done, waits('w', 'w', 20), ...stop({ task_id: 'a-w' })).status, 'stopped')
  assert.equal(row(agent('w', { finished: true, stopped: true }), waits('w', 'w', 20)).status, 'stopped')
  assert.equal(row(done, waits('w', 'w', 20), reports('w', 'w', 5, 'killed')).status, 'stopped')
  assert.equal(row(agent('w', { finished: true, startedAt: at(800), lastAt: at(780) }), waits('w', 'w', 780)).status, 'stopped')
})
