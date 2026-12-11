// Claude's turn is over while a background agent still works: Claude Code ends the turn (turn_duration with
// pendingBackgroundAgentCount, the Stop hook with background_tasks), the agent's calls fire the tool hooks, and its
// report starts the next turn. The records are shaped like those of Claude Code 2.1.340, with generic text.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { callHookCommand, execHook } from '../daemon/claude-cli.mts'
import { followAgents } from '../daemon/agents.mts'
import { parseLines, projectDirName } from '../daemon/transcript.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { helpersNeedingYou, helpersOwed, ringFor, turnOf, waitsOn, waitsOnText } from '../shared/held.mts'
import { waitingAgents } from '../shared/waiting.mts'

const AGENT = 'a1b2c3d4e5f6a7b8c'
const CALL = 'toolu_agent_call'
const at = (s: number): string => new Date(Date.parse('2026-12-09T13:15:00Z') + s * 1000).toISOString()
const now = Date.parse(at(120))
const line = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, sessionId: 's1', ...r })

const prompt = line({
  type: 'user',
  uuid: 'u1',
  timestamp: at(0),
  promptSource: 'typed',
  message: { role: 'user', content: 'Start a background agent that checks the build, then stop.' }
})
const launch = [
  line({
    type: 'assistant',
    uuid: 'm1',
    timestamp: at(2),
    message: {
      model: 'claude-haiku-5-5',
      role: 'assistant',
      stop_reason: 'tool_use',
      content: [
        {
          type: 'tool_use',
          id: CALL,
          name: 'Agent',
          input: { description: 'Check the build', subagent_type: 'general-purpose', run_in_background: 'true', prompt: 'Run the build.' }
        }
      ]
    }
  }),
  line({
    type: 'user',
    uuid: 'u2',
    timestamp: at(3),
    message: {
      role: 'user',
      content: [{ tool_use_id: CALL, type: 'tool_result', content: [{ type: 'text', text: 'Async agent launched successfully.' }] }]
    },
    toolUseResult: { isAsync: true, status: 'async_launched', agentId: AGENT, description: 'Check the build' }
  })
]
const reply = line({
  type: 'assistant',
  uuid: 'm2',
  timestamp: at(4),
  message: { model: 'claude-haiku-5-5', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Started it.' }] }
})
const stopSummary = line({ type: 'system', subtype: 'stop_hook_summary', uuid: 'h1', timestamp: at(4), hookCount: 1, preventedContinuation: false })
const turnEnd = (s: number, uuid: string): string =>
  line({ type: 'system', subtype: 'turn_duration', uuid, timestamp: at(s), durationMs: 3850, messageCount: 26, pendingBackgroundAgentCount: 1, isMeta: false })
// The agent's report: a hand-back message (isMeta, a turn of its own), then the notification after that turn.
const handback = line({
  type: 'user',
  uuid: 'u3',
  timestamp: at(60),
  isMeta: true,
  promptSource: 'system',
  origin: { kind: 'peer', from: AGENT, handback: true },
  message: { role: 'user', content: `<agent-message from="${AGENT}">\nThe build passes.\n</agent-message>` }
})
const answer = line({
  type: 'assistant',
  uuid: 'm3',
  timestamp: at(62),
  message: { model: 'claude-haiku-5-5', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'The build passes.' }] }
})
const notification = line({
  type: 'user',
  uuid: 'u4',
  timestamp: at(63),
  promptSource: 'system',
  origin: { kind: 'task-notification' },
  message: {
    role: 'user',
    content: `<task-notification>\n<task-id>${AGENT}</task-id>\n<tool-use-id>${CALL}</tool-use-id>\n<status>completed</status>\n<summary>Agent "Check the build" completed</summary>\n<result>The build passes.</result>\n</task-notification>`
  }
})

const items = (...lines: string[]): TranscriptItem[] => parseLines(lines)
const agentItem = (finished: boolean): TranscriptItem => ({
  k: 'agent',
  id: `agent:${AGENT}`,
  at: at(50),
  agentId: AGENT,
  toolUseId: CALL,
  type: 'general-purpose',
  model: null,
  description: 'Check the build',
  background: true,
  finished,
  tools: 3,
  last: 'Run the build',
  startedAt: at(3),
  lastAt: at(50)
})

test('the turn ended with a background agent at work: waiting for it', () => {
  assert.equal(waitingAgents(items(prompt, ...launch, reply, stopSummary, turnEnd(4, 't1')), now), 1)
  // Its own transcript says it still works.
  assert.equal(waitingAgents([...items(prompt, ...launch, reply, stopSummary, turnEnd(4, 't1')), agentItem(false)], now), 1)
})

test('while the turn runs, Claude is not waiting yet', () => {
  assert.equal(waitingAgents(items(prompt, ...launch), now), 0)
  assert.equal(waitingAgents(items(prompt, ...launch, reply), now), 0)
})

test("the agent's report ends the wait, and the turn it starts is no wait", () => {
  // The hand-back turn is running: Claude answers, the agent is still open.
  assert.equal(waitingAgents(items(prompt, ...launch, reply, turnEnd(4, 't1'), handback, answer), now), 0)
  // That turn ended, the notification came after it: nothing left to wait for.
  assert.equal(waitingAgents(items(prompt, ...launch, reply, turnEnd(4, 't1'), handback, answer, turnEnd(62, 't2'), notification), now), 0)
})

test('two agents: the first reports back, Claude goes on waiting for the second', () => {
  const second = [
    line({
      type: 'assistant',
      uuid: 'm9',
      timestamp: at(2),
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_second', name: 'Agent', input: { description: 'Check the docs', run_in_background: 'true' } }] }
    }),
    line({
      type: 'user',
      uuid: 'u9',
      timestamp: at(3),
      message: { role: 'user', content: [{ tool_use_id: 'toolu_second', type: 'tool_result', content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] },
      toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a0000000000000002' }
    })
  ]
  const start = [prompt, ...launch, ...second, reply, turnEnd(4, 't1')]
  assert.equal(waitingAgents(items(...start), now), 2)
  // 2.1.340 writes the first one's notification after the end of the turn its report started.
  assert.equal(waitingAgents(items(...start, handback, answer, turnEnd(62, 't2'), notification), now), 1)
})

test('an agent whose transcript says it finished is not waited for, even without a notification', () => {
  assert.equal(waitingAgents([...items(prompt, ...launch, reply, turnEnd(4, 't1')), agentItem(true)], now), 0)
})

test('a background command alone is no wait: Claude Code waits for agents only', () => {
  const bash = [
    line({
      type: 'assistant',
      uuid: 'b1',
      timestamp: at(2),
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_bash', name: 'Bash', input: { command: 'npm test', run_in_background: true } }] }
    }),
    line({
      type: 'user',
      uuid: 'b2',
      timestamp: at(3),
      message: { role: 'user', content: [{ tool_use_id: 'toolu_bash', type: 'tool_result', content: 'Command running in background with ID: bx1. Output is being written to: /tmp/x' }] },
      toolUseResult: { backgroundTaskId: 'bx1' }
    })
  ]
  assert.equal(waitingAgents(items(prompt, ...bash, reply, turnEnd(4, 't1')), now), 0)
})

// The status hook for tool calls, run as Claude Code runs it: the payload on stdin.
const status = join(tmp, 'state', 'hook-test.status')
const hook = (payload: Record<string, unknown>, before: string): string => {
  writeFileSync(status, before)
  // Windows runs the same hook in exec form (daemon/status-hook.mts).
  if (process.platform === 'win32') execFileSync(process.execPath, execHook('call', status).args, { input: JSON.stringify(payload) })
  else execFileSync('sh', ['-c', callHookCommand(status)], { input: JSON.stringify(payload) })
  return readFileSync(status, 'utf8')
}
const main = { session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 't1' }
const sub = { session_id: 's1', agent_id: AGENT, agent_type: 'general-purpose', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'sleep 6' }, tool_use_id: 't2' }

test("a call of Claude's own marks the session working", () => {
  assert.equal(hook(main, 'waiting'), 'working')
  assert.equal(hook(main, 'attention'), 'working')
})

test("a background agent's calls after the turn leave the session waiting", () => {
  assert.equal(hook(sub, 'waiting'), 'waiting')
  assert.equal(hook(sub, 'working'), 'working')
  // A permission prompt inside the subagent was answered: back to work.
  assert.equal(hook(sub, 'attention'), 'working')
})

test("the card's activity line: the latest call in words, past tense once its result is in", async () => {
  const config = join(tmp, 'claude-config')
  const dir = '/work/app'
  const sub = join(config, 'projects', projectDirName(dir), 's1', 'subagents')
  mkdirSync(sub, { recursive: true })
  writeFileSync(join(sub, `agent-${AGENT}.meta.json`), JSON.stringify({ agentType: 'general-purpose', description: 'Check the build', toolUseId: CALL, requestShape: 'background' }))
  const rec = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: true, agentId: AGENT, ...r })
  const call = (id: string, name: string, input: Record<string, unknown>, s: number): string =>
    rec({ type: 'assistant', uuid: `a-${id}`, timestamp: at(s), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
  const done = (id: string, s: number): string =>
    rec({ type: 'user', uuid: `r-${id}`, timestamp: at(s), message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'ok' }] } })
  const log = join(sub, `agent-${AGENT}.jsonl`)
  writeFileSync(log, [call('c1', 'Bash', { command: 'cd /work/app ; sed -n 1,118p src/stock.ts' }, 5), done('c1', 6), call('c2', 'Grep', { pattern: 'vitest' }, 7)].join('\n') + '\n')
  const seen: string[] = []
  const stop = followAgents(dir, 's1', (its) => its.forEach((it) => it.k === 'agent' && it.last && seen.push(it.last)), config)
  const until = async (what: string): Promise<void> => {
    for (let i = 0; i < 50 && !seen.includes(what); i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(seen.includes(what), `${what} in ${JSON.stringify(seen)}`)
  }
  await until('Searching for vitest')
  writeFileSync(log, readFileSync(log, 'utf8') + done('c2', 8) + '\n')
  await until('Searched for vitest')
  writeFileSync(log, readFileSync(log, 'utf8') + call('c3', 'Bash', { command: 'npm run build', description: 'Run the build' }, 9) + '\n')
  await until('Run the build')
  stop()
})

// ---- The wait seen from outside: sidebar, tabs, `larp ls`, notifications ----------------------------------------

const held = (p: Partial<Session> = {}): Session => ({
  id: 'lead',
  key: null,
  name: 'Lead',
  dir: '/repo',
  prompt: null,
  createdAt: at(0),
  status: 'waiting',
  statusAt: null,
  running: true,
  remote: null,
  waitsOn: { helpers: 2, agents: 0 },
  ...p
})

test('a turn that ended while helpers or agents work on is held, not my turn', () => {
  assert.equal(turnOf(held()), 'held')
  assert.equal(waitsOnText(held().waitsOn!), 'waiting on 2 helpers')
  assert.equal(waitsOnText({ helpers: 0, agents: 1 }), 'waiting on 1 agent')
  assert.equal(waitsOnText({ helpers: 1, agents: 2 }), 'waiting on 1 helper and 2 agents')
  assert.equal(turnOf(held({ waitsOn: null })), 'waiting')
  assert.equal(turnOf(held({ waitsOn: { helpers: 0, agents: 0 } })), 'waiting')
  assert.equal(turnOf(held({ status: 'working' })), 'working', 'a count left over from the last turn does not hold a running one')
  assert.equal(turnOf(held({ running: false })), 'stopped')
})

test('something that needs me wins over the wait: a permission, a question, a plan, a gate', () => {
  assert.equal(turnOf(held({ status: 'attention' })), 'attention')
  const ask = { title: 'Ready to code?', question: 'Would you like to proceed?', detail: null }
  assert.equal(turnOf(held({ ask })), 'attention')
  assert.equal(waitsOn(held({ ask })), null)
  assert.equal(turnOf(held({ asking: { id: 'g', question: 'Merge?', gate: 'merge', at: at(1) } })), 'attention')
})

test('notifications: none while held, one "your turn" when the wait ends, "needs you" always', () => {
  const working = held({ status: 'working', waitsOn: null })
  assert.equal(ringFor(working, held()), null, 'turn ended on a wait: no ring')
  assert.equal(ringFor(held(), held({ waitsOn: { helpers: 1, agents: 0 } })), null, 'one of two came back: no ring')
  assert.equal(ringFor(held(), held({ waitsOn: null })), 'waiting', 'the last came back or was stopped')
  assert.equal(ringFor(working, held({ waitsOn: null })), 'waiting', 'a plain turn end')
  assert.equal(ringFor(held(), held({ status: 'attention', waitsOn: null })), 'attention')
  assert.equal(ringFor(held({ waitsOn: null }), held({ waitsOn: null })), null, 'nothing changed')
  assert.equal(ringFor(held({ running: false }), held({ waitsOn: null })), null, 'a resume rings nothing')
})

test('which helpers a lead waits on', () => {
  const h = (id: string, p: Partial<Session>): Session => held({ id, parent: 'lead', waitsOn: null, ...p })
  const work = h('w', { status: 'working' })
  const asks = h('a', { status: 'working', asking: { id: 'q', question: 'Which DB?', gate: null, at: at(1) } })
  const needs = h('n', { status: 'attention' })
  const done = h('d', {})
  const stopped = h('s', { running: false, status: 'working' })
  const archived = h('x', { status: 'working', archived: true })
  const own = h('o', { waitsOn: { helpers: 0, agents: 1 } })
  assert.equal(helpersOwed('lead', [work, needs, done, stopped, archived]), 2, 'at work, or waiting for the user')
  assert.equal(helpersOwed('lead', [asks]), 0, 'one that asked the lead waits for the lead')
  assert.equal(helpersOwed('lead', [own]), 1, 'one that waits on its own agent comes back again')
  assert.equal(helpersOwed('lead', [done], new Set(['d'])), 1, 'its report is on its way')
})

test('a helper that waits for the user holds its lead and names itself there', () => {
  const h = (id: string, p: Partial<Session>): Session => held({ id, name: id.toUpperCase(), parent: 'lead', waitsOn: null, ...p })
  const prompt = h('p', { status: 'attention' })
  const onScreen = h('s', { ask: { title: 'File access', question: 'Allow access to this file?', detail: null } })
  const gate = h('g', { status: 'working', asking: { id: 'q', question: 'Push?', gate: 'push', at: at(1), answer: null } })
  // Its question to the lead is still open, but a prompt on its own screen needs the user first.
  const both = h('b', { status: 'attention', asking: { id: 'r', question: 'Which DB?', gate: null, at: at(1), answer: null } })
  const asks = h('a', { status: 'working', asking: { id: 'q', question: 'Which DB?', gate: null, at: at(1) } })
  const work = h('w', { status: 'working' })
  const keyed = h('k', { status: 'attention', key: 'ACME-7' })
  assert.equal(helpersOwed('lead', [prompt, onScreen, gate, both]), 4)
  assert.equal(helpersOwed('lead', [asks]), 0, 'a question to the lead alone is the lead\'s to answer')
  assert.deepEqual(helpersNeedingYou('lead', [prompt, onScreen, gate, both, asks, work, keyed]).map((c) => c.id), ['p', 's', 'g', 'b', 'k'])
  assert.deepEqual(helpersNeedingYou('lead', [h('x', { status: 'attention', archived: true }), h('o', { status: 'attention', running: false })]), [])
  assert.equal(waitsOnText({ helpers: 2, agents: 0, needs: ['API'] }), 'helper needs you: API')
  assert.equal(waitsOnText({ helpers: 3, agents: 1, needs: ['API', 'DB'] }), 'helpers need you: API, DB')
  assert.equal(waitsOnText({ helpers: 2, agents: 0, needs: [] }), 'waiting on 2 helpers')
  const lead = held({ waitsOn: { helpers: 1, agents: 0, needs: ['API'] } })
  assert.equal(turnOf(lead), 'held')
  assert.equal(turnOf(held({ ...lead, status: 'attention' })), 'attention', 'a prompt of its own still needs the user in the lead')
})

test('a gate rings "needs you" once per question, once its lead left it shut', () => {
  const h = (p: Partial<Session>): Session => held({ id: 'g', parent: 'lead', status: 'working', waitsOn: null, ...p })
  const q = (id: string, leadDone = true, answer: string | null = null) => ({ id, question: 'Push?', gate: 'push', at: at(1), answer, leadDone })
  assert.equal(ringFor(h({}), h({ asking: q('1', false) })), null, 'the lead has it: it may open the gate itself')
  assert.equal(ringFor(h({ asking: q('1', false) }), h({ asking: q('1') })), 'attention', 'the lead ended its turn with the gate shut')
  assert.equal(ringFor(h({ asking: q('1') }), h({ asking: q('1') })), null, 'the same gate rings no second time')
  assert.equal(ringFor(h({ asking: q('1') }), h({ asking: q('2') })), 'attention', 'a new gate rings')
  assert.equal(ringFor(h({ asking: q('1', false) }), h({ asking: q('1', true, 'go') })), null, 'answered')
  assert.equal(ringFor(h({}), h({ asking: { ...q('1'), gate: null } })), null, 'a question to the lead is not mine')
})
