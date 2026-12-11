// A helper's card in its lead's chat: the start_helper call becomes its own row, the card finds the helper by the
// id in the result, and says what the helper does now.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { chatRows } from '../shared/chat.mts'
import { helperCard, isStartHelperCall, startedHelper } from '../shared/helper-card.mts'

const at = '2026-12-11T10:00:00Z'
const mk = (p: Partial<Session> = {}): Session => ({
  id: 'h1',
  key: null,
  name: 'API',
  dir: '/repo',
  prompt: null,
  createdAt: at,
  status: 'working',
  statusAt: null,
  running: true,
  remote: null,
  parent: 'lead',
  kind: 'helper',
  ...p
})

test('a start_helper call is its own row; two in a row share one, like subagents', () => {
  const call = (id: string): TranscriptItem => ({ k: 'tool', id, at, name: 'start_helper', tool: 'mcp__larp__start_helper', summary: '', args: { dir: '/repo', prompt: 'p' } })
  const res = (id: string, sid: string): TranscriptItem => ({ k: 'result', id, at, ok: true, text: JSON.stringify({ id: sid, name: 'x', status: 'working' }) })
  const { rows } = chatRows([call('t1'), call('t2'), res('t1', 'aaaa1111-0000'), res('t2', 'bbbb2222-0000'), { k: 'tool', id: 't3', at, name: 'Read', tool: 'Read', summary: 'x', args: {} }])
  const helpers = rows.filter((r) => r.k === 'helpers')
  assert.equal(helpers.length, 1)
  assert.deepEqual(
    helpers[0].k === 'helpers' && helpers[0].calls.map((c) => startedHelper(c.result)),
    ['aaaa1111-0000', 'bbbb2222-0000']
  )
  assert.ok(rows.some((r) => r.k === 'tools'), 'other calls stay a tool run')
  assert.ok(isStartHelperCall({ tool: 'mcp__wusel__start_helper', args: {} }), 'transcripts from before the rename')
  assert.ok(isStartHelperCall({ tool: 'call_mcp_tool', args: { ServerName: 'larp', ToolName: 'start_helper', Arguments: '{}' } }), 'agy')
  assert.equal(startedHelper({ ok: false, text: 'a helper cannot start helpers of its own' }), null)
  assert.equal(startedHelper(undefined), null)
  const id = '3f2a9c1e-0b4d-4e8f-9a21-6c7d8e9f0a1b'
  const json = JSON.stringify({ id, name: 'API', status: 'working' }, null, 2)
  assert.equal(startedHelper({ ok: true, text: json }), id, 'Claude Code: the result text as the server sent it')
  assert.equal(startedHelper({ ok: true, text: `Tool output:\n${json}` }), id, 'agy: lines around it')
  assert.equal(startedHelper({ ok: true, text: JSON.stringify(json) }), id, 'agy: quoted once more')
  assert.equal(startedHelper({ ok: true, text: json.slice(0, 80) }), id, 'cut off after the id')
})

test('the card says what the helper does now and when it needs the user', () => {
  assert.deepEqual(
    (({ mark, label, line, needsYou }) => ({ mark, label, line, needsYou }))(helperCard(mk({ tasks: [{ content: 'Run the tests', status: 'in_progress', activeForm: 'Running the tests' }] }))),
    { mark: 'running', label: 'working', line: 'Running the tests', needsYou: false }
  )
  const gate = helperCard(mk({ asking: { id: 'q', question: 'May I merge #3?', gate: 'merge', at } }))
  assert.equal(gate.gate, 'merge')
  assert.equal(gate.needsYou, true)
  assert.match(gate.line, /gated step "merge"/)
  const asks = helperCard(mk({ asking: { id: 'q', question: 'Postgres or SQLite?\nmore', gate: null, at } }))
  assert.deepEqual([asks.label, asks.line, asks.needsYou], ['asks its lead', 'Postgres or SQLite?', false])
  const att = helperCard(mk({ status: 'attention', ask: { title: 'Bash', question: 'Do you want to proceed?', detail: null } }))
  assert.deepEqual([att.label, att.line, att.needsYou], ['needs you', 'Bash · Do you want to proceed?', true])
  const q = helperCard(mk({ running: false, queued: { after: ['abcdef1234'], model: null, effort: null, base: null, worktree: false } }), () => 'DEMO-1')
  assert.deepEqual([q.label, q.line], ['queued', 'Waits for DEMO-1'])
  const done = helperCard(mk({ status: 'waiting', last: { text: '\nPR #4 open, CI green.\nDetails', at } }))
  assert.deepEqual([done.mark, done.label, done.line], ['done', 'reported', 'PR #4 open, CI green.'])
  const failed = helperCard(mk({ running: false, exit: { code: 1, signal: null, at, afterMs: 10, lines: ['Error: bad flag'] } }))
  assert.deepEqual([failed.mark, failed.label], ['failed', 'exited with code 1'])
  assert.equal(helperCard(mk({ status: 'waiting', verified: { at, evidence: 'PR #4 merged' } })).line, 'PR #4 merged')
})
