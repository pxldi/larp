import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chatRows } from '../shared/chat.mts'
import { agentStatus, callOf } from '../shared/agent-view.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import type { AgentCli, SessionProcess } from '../daemon/agent-cli.mts'

const dir = await mkdtemp(join(tmpdir(), 'larp-omp-agents-test-'))
process.env.XDG_STATE_HOME = join(dir, 'state')
process.env.LOCALAPPDATA = join(dir, 'state')
const { ompCli } = await import('../daemon/omp-agent.mts')
const { ompSubagentParser, staleOmpAgents } = await import('../daemon/omp-subagents.mts')
const { STATE } = await import('../daemon/state.mts')
await mkdir(STATE, { recursive: true })
const fixture = fileURLToPath(new URL('./fixtures/omp-rpc.mjs', import.meta.url))
const cli = ompCli({ command: process.execPath, args: [fixture] })
const agentFile = join(dir, 'Kreide.jsonl')

type AgentItem = Extract<TranscriptItem, { k: 'agent' }>

async function until(f: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 3000
  while (!await f()) {
    if (Date.now() >= end) throw new Error('Timed out waiting for OMP.')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function open(launch: Awaited<ReturnType<AgentCli['start']>>, helpers = '') {
  assert.ok('open' in launch)
  const states: string[] = []
  const counts: number[] = []
  const proc = launch.open({ ...process.env, OMP_TEST_LOG: join(dir, 'rpc.jsonl'), OMP_TEST_AGENT_FILE: agentFile, OMP_TEST_HELPERS: helpers } as Record<string, string>, {
    state: (state: string) => states.push(state),
    thread: () => {},
    agents: (count: number) => counts.push(count)
  }) as SessionProcess
  const exited = new Promise((resolve) => proc.onExit(resolve))
  return { proc, states, counts, exited }
}

const read = async (session: Session): Promise<TranscriptItem[]> =>
  (await readFile(cli.transcriptPath(session)!, 'utf8').catch(() => '')).trim().split('\n').flatMap(cli.parser())
const cards = (items: TranscriptItem[]): Map<string, AgentItem> =>
  new Map(items.flatMap((item) => item.k === 'agent' ? [[item.agentId, item] as const] : []))

test('OMP subagents become agent cards, one tool call each, with the latest step and the end', async (t) => {
  const session = { id: 'helpers', dir, prompt: 'helpers' } as Session
  const run = open(await cli.start(session, { model: null, effort: null }))
  t.after(() => run.proc.kill())
  await until(() => run.states.includes('working') && run.states.at(-1) === 'idle')
  const items = await read(session)
  const rows = items.filter((item): item is AgentItem => item.k === 'agent')

  // Kreide: started, the task text, a call in flight, a finished call, the end. The repeated frame adds nothing.
  assert.deepEqual(rows.filter((row) => row.agentId === 'Kreide').map((row) => [row.description, row.tools, row.last, row.finished]), [
    ['Kreide', 0, 'Working…', false],
    ['Kreide: Polish the Kreide quarter. Keep the court open.', 0, 'Working…', false],
    ['Kreide: Polish the Kreide quarter. Keep the court open.', 0, 'Running a command', false],
    ['Kreide: Polish the Kreide quarter. Keep the court open.', 1, 'Ran make shaders', false],
    ['Kreide: Polish the Kreide quarter. Keep the court open.', 2, 'Read kit.py', true]
  ])
  const kreide = cards(items).get('Kreide')!
  assert.deepEqual([kreide.type, kreide.model, kreide.background, kreide.parent, kreide.stopped], ['Oh My Pi', 'gpt-test', true, null, false])
  assert.equal(cards(items).get('Lazarett')!.finished, false)
  assert.deepEqual(run.counts.at(-1), 1)

  // Each card hangs on a tool call of its own; OMP's one `task` call stays an ordinary tool row.
  const agents = chatRows(items).agents
  assert.deepEqual([...agents.keys()], ['omp-agent-tool:Kreide', 'omp-agent-tool:Lazarett'])
  assert.equal(agentStatus(callOf(items, kreide.toolUseId), kreide, false), 'done')
  const result = items.find((item) => item.k === 'result' && item.id === kreide.toolUseId)
  assert.equal(result?.k === 'result' && result.text, 'The focal point\nis the stepped gable.')
  assert.equal(items.filter((item) => item.k === 'tool' && item.tool === 'Agent').length, 2)

  // OMP stops: the subagent still at work ends as stopped.
  run.proc.kill()
  await run.exited
  const after = await read(session)
  const lazarett = cards(after).get('Lazarett')!
  assert.deepEqual([lazarett.finished, lazarett.stopped], [true, true])
  assert.equal(agentStatus(callOf(after, lazarett.toolUseId), lazarett, false), 'stopped')
  assert.equal(run.counts.at(-1), 0)
})

test('a subagent OMP aborted is a stopped card, and its session file opens as its conversation', async (t) => {
  const session = { id: 'aborted', dir, prompt: 'helpers' } as Session
  const run = open(await cli.start(session, { model: null, effort: null }), 'abort')
  t.after(() => run.proc.kill())
  await until(() => run.states.includes('working') && run.states.at(-1) === 'idle')
  const items = await read(session)
  const lazarett = cards(items).get('Lazarett')!
  assert.deepEqual([lazarett.finished, lazarett.stopped], [true, true])
  assert.equal(agentStatus(callOf(items, lazarett.toolUseId), lazarett, false), 'stopped')
  assert.equal(run.counts.at(-1), 0)

  assert.equal(cli.agentFile(session, 'Kreide'), agentFile)
  assert.equal(cli.agentFile(session, 'Nobody'), null)
  assert.equal(cli.agentFile(session, '__proto__'), null)
  assert.ok(cli.files(session).some((file) => file.endsWith('aborted.omp-agents.json')))

  const entry = (id: string, message: Record<string, unknown>): string => JSON.stringify({ type: 'message', id, timestamp: '2026-12-18T18:09:48.602Z', message })
  await writeFile(agentFile, [
    JSON.stringify({ type: 'session', version: 3, id: 'x' }),
    entry('u1', { role: 'user', content: [{ type: 'text', text: 'Polish the Kreide quarter.' }] }),
    entry('a1', { role: 'assistant', model: 'gpt-test', content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: '/repo/kit.py' } }, { type: 'toolCall', id: 'c2', name: 'bash', arguments: { command: 'make shaders' } }] }),
    entry('r1', { role: 'toolResult', toolCallId: 'c1', toolName: 'read', content: [{ type: 'text', text: 'def kit(): ...' }, { type: 'image', data: 'blob:sha256:0', mimeType: 'image/webp' }] }),
    entry('r2', { role: 'toolResult', toolCallId: 'c2', toolName: 'bash', isError: true, content: [{ type: 'text', text: 'make: no rule' }] }),
    entry('u2', { role: 'user', content: 'Use leaf and needle directly.' }),
    entry('a2', { role: 'assistant', model: 'gpt-test', content: [{ type: 'text', text: 'The focal point is the stepped gable.' }] }),
    '{broken'
  ].join('\n') + '\n')
  const own = (await readFile(agentFile, 'utf8')).trim().split('\n').flatMap(cli.parser({ sidechain: true }))
  assert.deepEqual(own.map((item) => [item.k, item.id, 'text' in item ? item.text : item.k === 'tool' ? `${item.tool} ${item.summary}` : '']), [
    ['user', 'u1', 'Polish the Kreide quarter.'],
    ['tool', 'c1', 'Read /repo/kit.py'],
    ['tool', 'c2', 'Bash make shaders'],
    ['result', 'c1', 'def kit(): ...'],
    ['result', 'c2', 'make: no rule'],
    ['user', 'u2', 'Use leaf and needle directly.'],
    ['assistant', 'a2', 'The focal point is the stepped gable.']
  ])
  assert.equal(own[0].k === 'user' && own[0].from, undefined)
  assert.equal(own[5].k === 'user' && own[5].from, 'lead')
  assert.equal(own[4].k === 'result' && own[4].ok, false)
  assert.equal(ompSubagentParser()('{"type":"message","id":"a","timestamp":"t","message":{"role":"assistant","content":[]}}').length, 0)
})

test('cards a previous OMP process left at work end when the session resumes', () => {
  const row = (agentId: string, finished: boolean, toolUseId = `omp-agent-tool:${agentId}`): AgentItem => ({
    k: 'agent', id: `agent:${agentId}`, at: 'then', agentId, toolUseId, type: 'Oh My Pi', model: null, description: agentId,
    parent: null, background: true, finished, tools: 1, last: 'Ran make', startedAt: 'then', lastAt: 'then'
  })
  const ended = staleOmpAgents([row('Kreide', false), row('Kreide', true), row('Lazarett', false), row('Other', false, 'toolu_1')], 'now')
  assert.deepEqual(ended.map((item) => [item.k, item.id]), [['agent', 'agent:Lazarett'], ['result', 'omp-agent-tool:Lazarett']])
  assert.deepEqual(ended[0].k === 'agent' && [ended[0].finished, ended[0].stopped, ended[0].lastAt, ended[0].startedAt], [true, true, 'now', 'then'])
})

test.after(() => rm(dir, { recursive: true, force: true }))
