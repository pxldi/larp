// How a subagent shows (state, line, nesting, its tab) and the messages LARP prepares for the session's Claude.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  agentChildren,
  agentHeadWithoutText,
  agentLine,
  agentMessageHead,
  agentMeta,
  agentStatus,
  agentStopRequest,
  agentTab,
  ancestry,
  callOf,
  descendants,
  isAgentTab,
  parseAgentTab,
  readAgentMessage,
  readAgentStop,
  type AgentInfo
} from '../shared/agent-view.mts'
import { chatRows } from '../shared/chat.mts'
import { withQuotes } from '../shared/quotes.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

const at = '2026-12-11T10:00:00.000Z'
const later = (s: number): string => new Date(Date.parse(at) + s * 1000).toISOString()

function agent(agentId: string, extra: Partial<AgentInfo> = {}): AgentInfo {
  return {
    k: 'agent',
    id: `agent:${agentId}`,
    at,
    agentId,
    toolUseId: `toolu_${agentId}`,
    type: 'Explore',
    model: null,
    description: `Task ${agentId}`,
    background: true,
    finished: false,
    tools: 0,
    last: null,
    startedAt: at,
    lastAt: at,
    ...extra
  }
}

test('the four states: running, done, stopped, failed', () => {
  assert.equal(agentStatus({}, agent('a'), false), 'running')
  assert.equal(agentStatus({}, agent('a', { finished: true }), false), 'done')
  assert.equal(agentStatus({}, agent('a', { finished: true, stopped: true }), false), 'stopped')
  assert.equal(agentStatus({ result: { ok: false, text: 'boom' } }, agent('a', { finished: true }), false), 'failed')
  assert.equal(agentStatus({ result: { ok: true, text: 'x', stopped: true } }, undefined, false), 'stopped')
  // Without its own files: a background agent runs until it reports, a foreground one while its parent works.
  assert.equal(agentStatus({ launched: true }, undefined, false), 'running')
  assert.equal(agentStatus({}, undefined, true), 'running')
  assert.equal(agentStatus({}, undefined, false), 'done')
})

test('a message resumes a finished agent: its own records after the result mean it runs again', () => {
  const result = { ok: true, text: 'Found it.', at }
  assert.equal(agentStatus({ result }, agent('a', { finished: true, lastAt: at }), false), 'done')
  // The daemon says it is not finished any more, and it wrote on well after the result.
  assert.equal(agentStatus({ result }, agent('a', { finished: false, lastAt: later(30) }), false), 'running')
  // Clock skew between the two files does not count.
  assert.equal(agentStatus({ result }, agent('a', { finished: false, lastAt: later(1) }), false), 'done')
})

test("the line under the title: what it does, or how it ended", () => {
  assert.equal(agentLine('running', agent('a', { last: 'Reading cart.ts' })), 'Reading cart.ts')
  assert.equal(agentLine('running', agent('a')), 'Starting…')
  assert.equal(agentLine('done', agent('a'), { text: '## Summary\n\n- **Totals** are fine' }), 'Summary')
  assert.equal(agentLine('done', agent('a')), 'Finished')
  assert.equal(agentLine('stopped', agent('a'), { text: '[Request interrupted by user]' }), 'Stopped before it finished')
  assert.equal(agentLine('failed', agent('a')), 'Failed')
  assert.equal(agentMeta('Explore', 'claude-demo', 1, (m) => m.toUpperCase()), 'Explore · CLAUDE-DEMO · 1 tool call')
  assert.equal(agentMeta('Plan', null, 0), 'Plan')
})

test('nested agents sit under the agent that started them, at any depth', () => {
  const list = [
    agent('p'),
    agent('c2', { parent: 'p', startedAt: later(20) }),
    agent('c1', { parent: 'p', startedAt: later(10) }),
    agent('g', { parent: 'c1' }),
    agent('other')
  ]
  const kids = agentChildren(list)
  assert.deepEqual(kids.get(null)?.map((a) => a.agentId), ['p', 'other'])
  assert.deepEqual(
    descendants(kids, 'p').map((d) => [d.info.agentId, d.depth]),
    [
      ['c1', 1],
      ['g', 2],
      ['c2', 1]
    ]
  )
  const byId = new Map(list.map((a) => [a.agentId, a]))
  assert.deepEqual(ancestry(byId, 'g'), ['p', 'c1', 'g'])
  assert.deepEqual(ancestry(byId, 'p'), ['p'])
  // A loop in broken data ends.
  const loop = new Map([
    ['x', agent('x', { parent: 'y' })],
    ['y', agent('y', { parent: 'x' })]
  ])
  assert.deepEqual(ancestry(loop, 'x'), ['y', 'x'])
  assert.deepEqual(descendants(agentChildren(loop.values()), 'x').map((d) => d.info.agentId), ['y'])
})

test("an agent's tab names its session and agent", () => {
  const id = agentTab('0a5e0000-0000-4000-8000-00000000ac3e', 'a4running000000dd')
  assert.equal(id, '@agent:0a5e0000-0000-4000-8000-00000000ac3e:a4running000000dd')
  assert.ok(isAgentTab(id))
  assert.deepEqual(parseAgentTab(id), { session: '0a5e0000-0000-4000-8000-00000000ac3e', agentId: 'a4running000000dd' })
  assert.equal(parseAgentTab('@agent:nothing'), null)
  assert.equal(parseAgentTab('@side:x'), null)
})

test('a message for an agent goes out as a paste and reads back for the chat', () => {
  const head = agentMessageHead('a4running000000dd', 'Check @src/cart.ts and /tmp')
  // Two lines at least, so the composer pastes it: a typed `@` or `/` would open Claude Code's completion.
  assert.ok(head.includes('\n'))
  const sent = withQuotes([{ text: head, raw: true }], 'Also look at the tax table.')
  assert.deepEqual(readAgentMessage(sent), { agentId: 'a4running000000dd', description: 'Check @src/cart.ts and /tmp', message: 'Also look at the tax table.' })
  assert.equal(readAgentMessage('Pass the salt'), null)
  // Only the id's own characters travel.
  assert.match(agentMessageHead('a1;rm -rf', ''), /background agent a1rm-rf with SendMessage/)
})

test('the stop request is one line with the id only', () => {
  const t = agentStopRequest('a4running000000dd')
  assert.ok(!t.includes('\n'))
  assert.equal(readAgentStop(t), 'a4running000000dd')
  assert.equal(readAgentStop(`${t} And more.`), null)
  assert.equal(agentStopRequest('a4"; /x @y'), 'Stop the background agent a4xy with TaskStop. This message asks for nothing else.')
})

test('the chat shows a message for an agent as one, and it starts a turn', () => {
  const sent = withQuotes([{ text: agentMessageHead('a7', 'Tax tables'), raw: true }], 'Use the 2026 rates.')
  const items: TranscriptItem[] = [
    { k: 'user', id: 'u1', at, text: 'Start the audit.' },
    { k: 'assistant', id: 'a1', at, text: 'Started.' },
    { k: 'user', id: 'u2', at, text: sent },
    { k: 'user', id: 'u3', at, text: agentStopRequest('a7'), queued: true }
  ]
  const { rows, turnStart } = chatRows(items)
  assert.deepEqual(
    rows.filter((r) => r.k === 'to-agent'),
    [
      { k: 'to-agent', id: 'u2', agentId: 'a7', description: 'Tax tables', message: 'Use the 2026 rates.', stop: false },
      { k: 'to-agent', id: 'u3', agentId: 'a7', description: '', message: '', stop: true }
    ]
  )
  assert.equal(rows[turnStart].id, 'u2')
})

test("an agent's call in the session: its launch, then its report", () => {
  const items: TranscriptItem[] = [
    { k: 'tool', id: 'toolu_a', at, name: 'Agent', tool: 'Agent', summary: '', args: {} },
    { k: 'result', id: 'toolu_a', at, ok: true, text: 'Async agent launched successfully. agentId: a1' }
  ]
  assert.deepEqual(callOf(items, 'toolu_a'), { launched: true })
  const note = (status: string): TranscriptItem => ({
    k: 'user',
    id: 'n',
    at: later(9),
    text: `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_a</tool-use-id>\n<status>${status}</status>\n<result>All good.</result>\n</task-notification>`
  })
  assert.deepEqual(callOf([...items, note('completed')], 'toolu_a'), { launched: true, result: { ok: true, text: 'All good.', at: later(9) } })
  assert.equal(callOf([...items, note('killed')], 'toolu_a').result?.stopped, true)
  assert.deepEqual(callOf(items, ''), {})
})

test('a message head with nothing typed under it is not sent', () => {
  const head = { text: agentMessageHead('a7', 'Tax tables'), raw: true }
  assert.equal(agentHeadWithoutText([head], ''), true)
  assert.equal(agentHeadWithoutText([head], '  \n'), true)
  assert.equal(agentHeadWithoutText([head], 'Use the 2026 rates.'), false)
  // Ordinary quotes may go alone.
  assert.equal(agentHeadWithoutText(['a line from the chat'], ''), false)
  assert.equal(agentHeadWithoutText([{ text: 'Pass the salt', raw: true }], ''), false)
})

test('a waiting agent shows as running, and its card takes only the final report', () => {
  const now = new Date().toISOString()
  const note = (use: string, summary: string, result: string): TranscriptItem => ({
    k: 'user',
    id: `n-${result}`,
    at: now,
    text: `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>${use}</tool-use-id>\n<status>completed</status>\n<summary>${summary}</summary>\n<result>${result}</result>\n</task-notification>`
  })
  const items: TranscriptItem[] = [
    { k: 'tool', id: 'toolu_a', at, name: 'Agent', tool: 'Agent', summary: '', args: {} },
    { k: 'result', id: 'toolu_a', at, ok: true, text: 'Async agent launched successfully.', bg: 'a1' },
    agent('a1', { toolUseId: 'toolu_a', finished: true }),
    note('toolu_a', 'Agent "X" is waiting on its own background work', 'Not yet.')
  ]
  const info = chatRows(items).agents.get('toolu_a')
  assert.equal(info?.waiting, true)
  assert.deepEqual(callOf(items, 'toolu_a'), { launched: true })
  assert.equal(agentStatus(callOf(items, 'toolu_a'), info, false), 'running')
  assert.equal(agentLine('running', info, undefined), 'Waiting on its background work')
  // Resumed with SendMessage: the report names that call.
  const all = [...items, note('toolu_send', 'Agent "X" finished', 'All good.')]
  assert.equal(chatRows(all).agents.get('toolu_a')?.waiting, undefined)
  assert.equal(callOf(all, 'toolu_a').result?.text, 'All good.')
})
