// Messages typed while Claude works. Claude Code logs its queue (`queue-operation` records) and hands a queued message
// over at the next tool result as a `queued_command` attachment, or makes it the next prompt once the turn ends or is
// stopped. The record shapes below are copied from Claude Code 2.1.340 (and 2.1.226 where they differ), with the
// text, paths and ids replaced.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLines } from '../daemon/transcript.mts'
import { background } from '../shared/background.mts'
import { chatRows, currentTurn, turnStartTime } from '../shared/chat.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { sentAlive, shownWaiting, unsent, waiting, type Sent } from '../shared/queue.mts'

const env = {
  userType: 'external',
  entrypoint: 'cli',
  cwd: '/home/user/acme',
  sessionId: '00000000-0000-4000-8000-000000000001',
  version: '2.1.340',
  gitBranch: 'main'
}
let n = 0
const uuid = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const at = (s: number): string => new Date(Date.parse('2026-12-09T09:00:00Z') + s * 1000).toISOString()

const prompt = (s: number, text: string): object => ({
  parentUuid: null,
  isSidechain: false,
  promptId: uuid(),
  type: 'user',
  message: { role: 'user', content: text },
  uuid: uuid(),
  timestamp: at(s),
  permissionMode: 'default',
  origin: { kind: 'human' },
  promptSource: 'typed',
  ...env
})
const bash = (s: number, id: string, command = 'npm test'): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  message: {
    model: 'claude-opus-5-5',
    id: `msg_${id}`,
    type: 'message',
    role: 'assistant',
    content: [{ type: 'tool_use', id, name: 'Bash', input: { command, description: 'Run the tests' } }],
    stop_reason: 'tool_use',
    usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 20 }
  },
  type: 'assistant',
  uuid: uuid(),
  timestamp: at(s),
  ...env
})
const result = (s: number, id: string, extra: object = {}): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  type: 'user',
  message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: '(Bash completed with no output)', is_error: false }] },
  uuid: uuid(),
  timestamp: at(s),
  toolUseResult: { stdout: '', stderr: '', interrupted: false, isImage: false },
  ...extra,
  ...env
})
const reply = (s: number, text = 'All done.'): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  message: { model: 'claude-opus-5-5', id: `msg_${s}`, type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' },
  type: 'assistant',
  uuid: uuid(),
  timestamp: at(s),
  ...env
})
const turnEnd = (s: number, ms: number): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  type: 'system',
  subtype: 'turn_duration',
  durationMs: ms,
  messageCount: 18,
  timestamp: at(s),
  uuid: uuid(),
  isMeta: false,
  ...env
})
const interrupt = (s: number): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  type: 'user',
  message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] },
  uuid: uuid(),
  timestamp: at(s),
  ...env
})
const enqueue = (s: number, content: string): object => ({ type: 'queue-operation', operation: 'enqueue', timestamp: at(s), sessionId: env.sessionId, content })
const dequeue = (s: number): object => ({ type: 'queue-operation', operation: 'dequeue', timestamp: at(s), sessionId: env.sessionId })
const absorbed = (s: number, content: string): object => ({
  type: 'queue-operation',
  operation: 'remove',
  timestamp: at(s),
  sessionId: env.sessionId,
  content,
  reason: 'absorbed_mid_turn',
  commandUuid: uuid(),
  deliveryId: uuid()
})
const popAll = (s: number, content: string): object => ({ type: 'queue-operation', operation: 'popAll', timestamp: at(s), sessionId: env.sessionId, content })
/** A message I typed, handed over mid-turn. Its time is when it was typed, earlier than the result before it. */
const handed = (s: number, prompt: unknown, extra: object = {}): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  attachment: {
    type: 'queued_command',
    prompt,
    source_uuid: uuid(),
    delivery_id: uuid(),
    commandMode: 'prompt',
    origin: { kind: 'human' },
    timestamp: at(s),
    humanTurn: true
  },
  type: 'attachment',
  uuid: uuid(),
  timestamp: at(s),
  rendered: [{ content: '<system-reminder>\nThe user sent a new message while you were working:\n…\n</system-reminder>' }],
  renderedRole: 'system',
  ...extra,
  ...env
})
const NOTE = (task: string, tool?: string): string =>
  `<task-notification>\n<task-id>${task}</task-id>\n${tool ? `<tool-use-id>${tool}</tool-use-id>\n` : ''}<status>completed</status>\n<summary>Background command "Run the tests" completed (exit code 0)</summary>\n</task-notification>`
/** A background task's notification handed over mid-turn, as the desktop app's Claude Code writes it. */
const noteNew = (s: number, task: string, tool?: string): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  attachment: {
    type: 'queued_command',
    prompt: NOTE(task, tool),
    source_uuid: uuid(),
    delivery_id: uuid(),
    commandMode: 'task-notification',
    origin: { kind: 'task-notification', producer: 'session-task' },
    runId: uuid(),
    timestamp: at(s)
  },
  type: 'attachment',
  uuid: uuid(),
  timestamp: at(s),
  ...env
})
/** The same in the CLI's 2.1.226 shape: no origin, no source. */
const noteOld = (s: number, task: string): object => ({
  parentUuid: uuid(),
  isSidechain: false,
  attachment: { type: 'queued_command', prompt: NOTE(task), commandMode: 'task-notification', timestamp: at(s) },
  type: 'attachment',
  uuid: uuid(),
  timestamp: at(s),
  ...env,
  version: '2.1.226'
})

const lines = (...recs: object[]): string[] => recs.map((r) => JSON.stringify(r))
const parsed = (...recs: object[]): TranscriptItem[] => parseLines(lines(...recs))
const users = (items: TranscriptItem[]): string[] => items.flatMap((it) => (it.k === 'user' ? [`${it.queued ? 'queued: ' : ''}${it.text}`] : []))

/** Two messages typed during one command, handed over with its result (2.1.340, in file order). */
const midTurn = (): object[] => [
  prompt(0, 'Run the test suite for ACME'),
  bash(1, 'toolu_01'),
  enqueue(4, 'first queued note'),
  enqueue(7, 'second queued note'),
  absorbed(15, 'first queued note'),
  absorbed(15, 'second queued note'),
  result(15, 'toolu_01'),
  handed(4, 'first queued note'),
  handed(7, 'second queued note'),
  reply(16),
  turnEnd(16, 16_000)
]

test('messages handed over mid-turn become my messages, in file order, after the result', () => {
  const items = parsed(...midTurn())
  assert.deepEqual(users(items), ['Run the test suite for ACME', 'queued: first queued note', 'queued: second queued note'])
  const { rows } = chatRows(items)
  assert.deepEqual(
    rows.map((r) => (r.k === 'user' ? `user ${r.text}` : r.k)),
    ['user Run the test suite for ACME', 'tools', 'user first queued note', 'user second queued note', 'assistant', 'turn']
  )
})

test('a message handed over mid-turn does not start a turn: the clock keeps the prompt time', () => {
  const recs = midTurn().slice(0, 9)
  const items = parsed(...recs)
  const turn = currentTurn(items)
  assert.equal(items[turn.start].k === 'user' && items[turn.start].text, 'Run the test suite for ACME')
  const now = Date.parse(at(20))
  assert.equal(turnStartTime(items, now, now), Date.parse(at(0)))
  // The chat's live rows start at the prompt too.
  assert.equal(chatRows(items).turnStart, 0)
  // Claude's reply after the handed-over message is still the same turn.
  const more = parsed(...recs, reply(16, 'Noted, going on.'), bash(17, 'toolu_02'))
  assert.equal(turnStartTime(more, now, now), Date.parse(at(0)))
})

test('the queue shows what waits, and empties as messages are handed over', () => {
  const recs = midTurn()
  assert.deepEqual(waiting(parsed(...recs.slice(0, 3))).map((w) => w.text), ['first queued note'])
  assert.deepEqual(waiting(parsed(...recs.slice(0, 4))).map((w) => w.text), ['first queued note', 'second queued note'])
  assert.deepEqual(waiting(parsed(...recs.slice(0, 5))).map((w) => w.text), ['second queued note'])
  assert.deepEqual(waiting(parsed(...recs)), [])
})

test('a message queued as the turn ends becomes the next prompt (dequeue, then a user record)', () => {
  const recs = [
    prompt(0, 'Run the test suite for ACME'),
    bash(1, 'toolu_01'),
    result(15, 'toolu_01'),
    enqueue(17, 'note at the end'),
    dequeue(19),
    reply(19),
    turnEnd(19, 19_000),
    prompt(19, 'note at the end')
  ]
  assert.deepEqual(waiting(parsed(...recs.slice(0, 4))).map((w) => w.text), ['note at the end'])
  const items = parsed(...recs)
  assert.deepEqual(waiting(items), [])
  assert.equal(users(items).at(-1), 'note at the end')
  const turn = currentTurn(items)
  assert.equal(turn.start, items.length - 1)
})

test('Esc keeps the queue: each queued message becomes a prompt after the interrupt', () => {
  const recs = [
    prompt(0, 'Run the test suite for ACME'),
    bash(1, 'toolu_01'),
    enqueue(4, 'first of two'),
    enqueue(6, 'second of two'),
    dequeue(8),
    dequeue(8),
    result(8, 'toolu_01', { toolUseResult: 'Error: interrupted' }),
    interrupt(8),
    prompt(8, 'first of two'),
    prompt(8, 'second of two')
  ]
  assert.deepEqual(waiting(parsed(...recs.slice(0, 4))).map((w) => w.text), ['first of two', 'second of two'])
  const items = parsed(...recs)
  assert.deepEqual(waiting(items), [])
  assert.deepEqual(users(items).slice(-2), ['first of two', 'second of two'])
})

test('Up in the terminal takes the whole queue back into its input line', () => {
  const items = parsed(prompt(0, 'Run the test suite for ACME'), bash(1, 'toolu_01'), enqueue(4, 'queued then pulled'), popAll(6, 'queued then pulled'))
  assert.deepEqual(waiting(items), [])
})

test('a stale queue left by an earlier run is gone at the next prompt, and hidden once idle', () => {
  const recs = [prompt(0, 'Run the test suite for ACME'), bash(1, 'toolu_01'), enqueue(4, 'lost in a crash')]
  const items = parsed(...recs)
  assert.equal(shownWaiting(items, true, Date.parse(at(3600))).length, 1)
  assert.equal(shownWaiting(items, false, Date.parse(at(3600))).length, 0)
  assert.equal(shownWaiting(items, false, Date.parse(at(10))).length, 1)
  assert.deepEqual(waiting(parsed(...recs, prompt(4000, 'Start again'))), [])
})

test('a pasted block and a picture keep their text, without the paste tags', () => {
  const paste = '<pasted_content id="b380">\nline one\nline two\n</pasted_content id="b380">'
  const pic = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNocFDAihiGlgQA+gM4Acru2/oAAAAASUVORK5CYII='
  const items = parsed(
    prompt(0, 'Run the test suite for ACME'),
    bash(1, 'toolu_01'),
    enqueue(3, paste),
    enqueue(5, '[Image #2] look at this'),
    absorbed(15, paste),
    absorbed(15, '[Image #2] look at this'),
    result(15, 'toolu_01'),
    handed(3, paste),
    handed(5, [
      { type: 'text', text: '[Image #2] look at this' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pic } }
    ], { imagePasteIds: [2] })
  )
  const queued = items.filter((it) => it.k === 'user' && it.queued)
  assert.equal(queued[0].k === 'user' && queued[0].text, 'line one\nline two')
  assert.equal(queued[1].k === 'user' && queued[1].text, '[Image #2] look at this')
  assert.deepEqual(queued[1].k === 'user' && queued[1].images, [`data:image/png;base64,${pic}`])
  const q = items.find((it) => it.k === 'queue' && it.op === 'enqueue')
  assert.equal(q?.k === 'queue' && q.text, 'line one\nline two')
})

test('handed-over messages that are not mine stay out of the chat', () => {
  const peer = handed(5, '<cross-session-message from="local_x">Hello</cross-session-message>')
  ;(peer as { attachment: Record<string, unknown> }).attachment.origin = { kind: 'peer', from: 'local_x' }
  ;(peer as { attachment: Record<string, unknown> }).attachment.isMeta = true
  const monitor = handed(6, '<ci-monitor-event>build passed</ci-monitor-event>')
  ;(monitor as { attachment: Record<string, unknown> }).attachment.origin = null
  const side = handed(7, 'a subagent note')
  ;(side as { isSidechain: boolean }).isSidechain = true
  const items = parsed(prompt(0, 'Run the test suite for ACME'), bash(1, 'toolu_01'), result(9, 'toolu_01'), peer, monitor, side)
  assert.deepEqual(users(items), ['Run the test suite for ACME'])
})

test('a notification handed over mid-turn ends its background task, keeps the turn, and shows as a note', () => {
  for (const note of [noteNew, noteOld]) {
    const bgResult = result(3, 'toolu_bg', { toolUseResult: { stdout: '', stderr: '', backgroundTaskId: 'b7q2' } })
    const before = [prompt(0, 'Run the test suite for ACME'), bash(1, 'toolu_bg'), bgResult, bash(4, 'toolu_02')]
    const now = Date.parse(at(60))
    assert.equal(background(parsed(...before), now).length, 1)
    const items = parsed(...before, result(30, 'toolu_02'), note(20, 'b7q2'))
    assert.deepEqual(background(items, now), [])
    assert.equal(turnStartTime(items, now, now), Date.parse(at(0)))
    assert.ok(chatRows(items).rows.some((r) => r.k === 'note' && /Run the tests/.test(r.text)))
  }
})

test('a background agent whose own transcript says it finished is done before its notification comes', () => {
  const agent = (finished: boolean): TranscriptItem => ({
    k: 'agent',
    id: 'agent-a1',
    at: at(40),
    agentId: 'a1',
    toolUseId: 'toolu_agent',
    type: 'general-purpose',
    model: null,
    description: 'Look into the flaky test',
    background: true,
    finished,
    tools: 4,
    last: null,
    startedAt: at(2),
    lastAt: at(40)
  })
  const launch: TranscriptItem[] = [
    { k: 'tool', id: 'toolu_agent', at: at(1), name: 'Agent', tool: 'Agent', summary: '', args: { description: 'Look into the flaky test' } },
    { k: 'result', id: 'toolu_agent', at: at(2), ok: true, text: 'Async agent launched successfully.', bg: 'a1' }
  ]
  const now = Date.parse(at(60))
  assert.equal(background([...launch, agent(false)], now).length, 1)
  // The main thread waits at a permission prompt: no notification yet, but the agent is done.
  assert.deepEqual(background([...launch, agent(true)], now), [])
})

test('a sent message shows until its enqueue is in the transcript, and never twice', () => {
  const base = parsed(prompt(0, 'Run the test suite for ACME'), bash(1, 'toolu_01'))
  const mine = (text: string, from: number, queued = true): Sent => ({ id: text, text, images: [], from, queued, at: 0 })
  const a = mine('first queued note', base.length)
  const b = mine('second queued note', base.length)
  assert.deepEqual(unsent([a, b], base), [a, b])
  const one = [...base, ...parsed(enqueue(4, 'first queued note'))]
  assert.deepEqual(unsent([a, b], one), [b])
  const both = [...one, ...parsed(enqueue(7, 'second queued note'))]
  assert.deepEqual(unsent([a, b], both), [])
  // What the transcript holds and what is still local add up to each message once.
  const shown = (items: TranscriptItem[]): string[] => [...waiting(items).map((w) => w.text), ...unsent([a, b], items).map((s) => s.text)]
  assert.deepEqual(shown(base), ['first queued note', 'second queued note'])
  assert.deepEqual(shown(one), ['first queued note', 'second queued note'])
  assert.deepEqual(shown(both), ['first queued note', 'second queued note'])
  // A picture's mark makes the text differ: the next enqueue takes it all the same.
  const pic = mine('look at this', base.length)
  assert.deepEqual(unsent([pic], [...base, ...parsed(enqueue(4, '[Image #1] look at this'))]), [])
  const odd = mine('Context block', base.length)
  assert.deepEqual(unsent([odd], [...base, ...parsed(enqueue(4, 'Something else entirely'))]), [])
  // A prompt sent while idle is taken by its user record (2.1.340 writes no enqueue for it).
  const idle = mine('Now the docs', base.length, false)
  assert.deepEqual(unsent([idle], [...base, ...parsed(prompt(30, 'Now the docs'))]), [])
})

test('agy logs no queue: the prompt row a queued message became takes it, also when two came out as one', () => {
  const agy: TranscriptItem[] = [
    { k: 'user', id: 'u1', at: at(0), text: 'Run the test suite for ACME' },
    { k: 'tool', id: 'c1', at: at(1), name: 'Bash', tool: 'Bash', summary: '', args: {} }
  ]
  const mine = (text: string): Sent => ({ id: text, text, images: [], from: agy.length, queued: true, at: 0 })
  const a = mine('first queued note')
  const b = mine('second queued note')
  assert.deepEqual(unsent([a, b], agy), [a, b])
  const joined: TranscriptItem = { k: 'user', id: 'u2', at: at(20), text: 'first queued note\nsecond queued note' }
  assert.deepEqual(unsent([a, b], [...agy, joined]), [])
  const other: TranscriptItem = { k: 'user', id: 'u3', at: at(20), text: 'something the CLI reworded' }
  assert.deepEqual(unsent([a, b], [...agy, other]), [b])
})

test('a queued message the transcript never shows goes once the session has been idle a while', () => {
  const s: Sent = { id: 'x', text: 'x', images: [], from: 0, queued: true, at: 1000 }
  assert.ok(sentAlive(s, 600_000, null))
  assert.ok(sentAlive(s, 20_000, 10_000))
  assert.ok(!sentAlive(s, 30_000, 10_000))
  const idle: Sent = { ...s, queued: false }
  assert.ok(sentAlive(idle, 15_000, null))
  assert.ok(!sentAlive(idle, 25_000, null))
})
