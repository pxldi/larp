// What agy sessions gained after the first version: subagents as cards (parser and follower), the model menu's
// grouping of `agy models`, the quota meter from `agy usage`, agy's slash commands, and /compact in the chat.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { mapAgyUsage } from '../shared/accounts.mts'
import { FEATURES, UNSUPPORTED } from '../shared/agent-kind.mts'
import { currentAgyModel, groupAgyModels, slugFor } from '../shared/agy-models.mts'
import { chatRows } from '../shared/chat.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { parseModels } from '../daemon/agent-info.mts'
import { followAgyAgents, QUIET_MS } from '../daemon/agy-agents.mts'
import { agyCli } from '../daemon/agy-cli.mts'
import { agyMessage, agyParser, agyTranscriptPath } from '../daemon/agy-transcript.mts'
import { parseLines } from '../daemon/transcript.mts'
import { UsagePoller } from '../src/main/usage.mts'
import { listAgyCommands } from '../src/main/commands.ts'

after(() => rmSync(tmp, { recursive: true, force: true }))

const FIX = join(import.meta.dirname, 'fixtures/agy')
const lines = (f: string): string[] => readFileSync(join(FIX, f), 'utf8').split('\n').filter(Boolean)
const PARENT = lines('subagent-parent.jsonl')
const CHILD = lines('subagent-child.jsonl')
const CHILD_ID = '7352b66f-804b-48fb-828e-b7da4961a294'
type Tool = Extract<TranscriptItem, { k: 'tool' }>

test('agy subagent: invoke_subagent is an Agent call; the receipt is no result, the child’s message is', () => {
  const started: [string, string][] = []
  const items = parseLines(PARENT, agyParser({ onChild: (c, id) => started.push([c, id]) }))
  const call = items.find((i): i is Tool => i.k === 'tool' && i.tool === 'Agent')!
  assert.equal(call.args.description, 'File Counter')
  assert.equal(call.args.subagent_type, 'research')
  assert.deepEqual(started, [[CHILD_ID, call.id]])
  const results = items.filter((i) => i.k === 'result' && i.id === call.id)
  assert.equal(results.length, 1, 'only the answer, not the "Created the following subagent" receipt')
  assert.ok(results[0].k === 'result' && results[0].text.startsWith('There is 1 file'))
  // In the chat it is a card with that answer, followed by the parent's own reply.
  const { rows } = chatRows(items)
  assert.deepEqual(
    rows.map((r) => r.k),
    ['user', 'agents', 'assistant', 'assistant']
  )
  const card = rows.find((r) => r.k === 'agents')
  assert.ok(card?.k === 'agents' && card.calls[0].result?.text.startsWith('There is 1 file'))
})

test('agy subagent: its own transcript starts with the brief its parent sent', () => {
  const items = parseLines(CHILD, agyParser({ sidechain: true }))
  const first = items[0]
  assert.ok(first.k === 'user' && first.text.startsWith('Count the files in the repository'))
  assert.equal(items.filter((i) => i.k === 'tool').length, 2, 'run_command and send_message')
  // Outside a subagent's view a message from an unknown sender is not shown.
  assert.equal(parseLines(CHILD, agyParser()).filter((i) => i.k === 'user').length, 0)
})

test('agy subagent: a message row as sender and text', () => {
  const m = agyMessage('<SYSTEM_MESSAGE>\n[Message] timestamp=x sender=7352b66f-804b-48fb-828e-b7da4961a294 priority=P content=two\nlines\n</SYSTEM_MESSAGE>')
  assert.deepEqual(m, { sender: CHILD_ID, text: 'two\nlines' })
  assert.equal(agyMessage('[Message] timestamp=x content=no sender'), null)
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 3000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}

test('agy subagent: followed as a card item, running until its last step answers without a tool', async () => {
  const data = join(tmp, 'agy-data')
  const parentId = '16f0a3cf-94c4-4947-9068-36a153764209'
  const p = agyTranscriptPath(data, parentId)
  const c = agyTranscriptPath(data, CHILD_ID)
  mkdirSync(dirname(p), { recursive: true })
  mkdirSync(dirname(c), { recursive: true })
  writeFileSync(p, `${PARENT.slice(0, 3).join('\n')}\n`)
  writeFileSync(c, `${CHILD.slice(0, 2).join('\n')}\n`)
  let conv: string | null = null
  const got = new Map<string, Extract<TranscriptItem, { k: 'agent' }>>()
  const stop = followAgyAgents(data, () => conv, (items) => items.forEach((i) => i.k === 'agent' && got.set(i.id, i)), { pollMs: 20 })
  try {
    await sleep(80)
    assert.equal(got.size, 0, 'nothing before agy has picked the conversation')
    conv = parentId
    await until('the card', () => got.size === 1)
    const a = got.get(`agent:${CHILD_ID}`)!
    const call = parseLines(PARENT, agyParser()).find((i): i is Tool => i.k === 'tool' && i.tool === 'Agent')!
    assert.equal(a.toolUseId, call.id)
    assert.equal(a.type, 'research')
    assert.equal(a.description, 'File Counter')
    assert.equal(a.model, 'gemini-4-hydrogen-low')
    assert.equal(a.tools, 1)
    // The latest call in words, as the card shows it: the command's own description.
    assert.equal(a.last, 'Count repository files')
    assert.equal(a.finished, false)
    writeFileSync(c, `${CHILD.join('\n')}\n`)
    await until('finished', () => got.get(`agent:${CHILD_ID}`)!.finished)
    assert.equal(got.get(`agent:${CHILD_ID}`)!.tools, 2)
  } finally {
    stop()
  }
})

test('agy subagent: one stopped halfway counts as finished once its file is quiet', async () => {
  const data = join(tmp, 'agy-quiet')
  const parentId = '00000000-0000-4000-8000-000000000001'
  const p = agyTranscriptPath(data, parentId)
  const c = agyTranscriptPath(data, CHILD_ID)
  mkdirSync(dirname(p), { recursive: true })
  mkdirSync(dirname(c), { recursive: true })
  writeFileSync(p, `${PARENT.slice(0, 3).join('\n')}\n`)
  writeFileSync(c, `${CHILD.slice(0, 2).join('\n')}\n`)
  const old = (Date.now() - QUIET_MS - 60_000) / 1000
  utimesSync(c, old, old)
  let last: Extract<TranscriptItem, { k: 'agent' }> | null = null
  const stop = followAgyAgents(data, () => parentId, (items) => items.forEach((i) => i.k === 'agent' && (last = i)), { pollMs: 20 })
  try {
    await until('the card', () => last != null)
    assert.equal(last!.finished, true)
  } finally {
    stop()
  }
})

test('agy subagent: its transcript only for a subagent agy lists under the session', () => {
  const data = join(tmp, 'agy-files')
  const cli = agyCli({ agyData: data })
  const s = { id: 'w1', agentId: '16f0a3cf-94c4-4947-9068-36a153764209' } as never
  assert.equal(cli.agentFile(s, CHILD_ID), null)
  const meta = join(data, 'brain', '16f0a3cf-94c4-4947-9068-36a153764209', '.system_generated', 'subagents', `${CHILD_ID}.json`)
  mkdirSync(dirname(meta), { recursive: true })
  writeFileSync(meta, readFileSync(join(FIX, 'subagent-meta.json')))
  assert.equal(cli.agentFile(s, CHILD_ID), agyTranscriptPath(data, CHILD_ID))
  assert.equal(cli.agentFile(s, '../../etc'), null)
})

const MODELS = parseModels(`Fetching available models...
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-neon-medium\tGemini 4 Neon (Medium)
gemini-4-neon-low\tGemini 4 Neon (Low)
gemini-4-carbon-medium\tGemini 4 Carbon (Medium)
gemini-4-carbon-high\tGemini 4 Carbon (High)
gemini-4-carbon-low\tGemini 4 Carbon (Low)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
gemini-pro-orchestrator\tOrchestrator (Carbon)
claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)
claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)
claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)
`)

test('agy models: one entry per model with its efforts in order; variants without an effort stand alone', () => {
  const g = groupAgyModels(MODELS)
  assert.deepEqual(
    g.map((m) => [m.name, m.efforts.join(',')]),
    [
      ['Gemini 4 Neon', 'low,medium,high,xhigh'],
      ['Gemini 4 Carbon', 'low,medium,high'],
      ['Orchestrator (Neon)', ''],
      ['Orchestrator (Carbon)', ''],
      ['Claude Sonnet 5.5', 'low,medium,high']
    ]
  )
  assert.deepEqual(g[0].slugs, ['gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-4-neon-xhigh'])
  assert.deepEqual(currentAgyModel(g, 'gemini-4-neon-xhigh'), { model: g[0], effort: 'xhigh' })
  assert.deepEqual(currentAgyModel(g, 'gemini-pro-orchestrator-neon'), { model: g[2], effort: null })
  assert.deepEqual(currentAgyModel(g, 'gemini-4-carbon-max'), { model: g[1], effort: null }, 'at an effort the list does not have')
  assert.equal(currentAgyModel(g, 'gemini-9-low'), null)
  // Switching keeps the effort when the model has it, else high, else its highest.
  assert.equal(slugFor(g[1], 'medium'), 'gemini-4-carbon-medium')
  assert.equal(slugFor(g[1], 'xhigh'), 'gemini-4-carbon-high')
  assert.equal(slugFor(g[2], 'low'), 'gemini-pro-orchestrator-neon')
})

const USAGE = `Gemini Models\tWeekly Limit Remaining\t74%\t2026-12-13T16:00:15Z
Gemini Models\tFive Hour Limit Remaining\t93%\t2026-12-08T23:08:32Z
Claude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z
Claude and GPT models\tFive Hour Limit Remaining\t99%\t2026-12-08T23:23:35Z
`

test('agy usage: used percent per bucket, five hours before the week; no reset for an unset time', () => {
  assert.deepEqual(mapAgyUsage(`Some banner\n${USAGE}\nerror: x`), [
    { label: '5h · Gemini', pct: 7, resetsAt: '2026-12-08T23:08:32Z' },
    { label: 'Week · Gemini', pct: 26, resetsAt: '2026-12-13T16:00:15Z' },
    { label: '5h · Claude & GPT', pct: 1, resetsAt: '2026-12-08T23:23:35Z' },
    { label: 'Week · Claude & GPT', pct: 0, resetsAt: null }
  ])
  assert.deepEqual(mapAgyUsage('agy: not signed in'), [])
})

test('agy usage: the meter comes last, after the Claude accounts, and survives a failed ask', async () => {
  let fail = false
  const agy = { account: { id: 'agy', name: 'Antigravity', provider: 'agy' as const }, windows: mapAgyUsage(USAGE), problem: null, updatedAt: 'x' }
  let t = 0
  const poller = new UsagePoller(
    {
      accounts: async () => [],
      readText: async () => null,
      fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
      home: '/home/user',
      now: () => t,
      agy: async () => {
        if (fail) throw new Error('daemon away')
        return agy
      }
    },
    () => {}
  )
  const list = await poller.poll()
  assert.equal(list.at(-1)?.account.id, 'agy')
  fail = true
  t += 10 * 60_000
  assert.equal((await poller.poll()).at(-1)?.windows.length, 4)
})

test('agy commands: agy’s own and the skills of the workspace, folded descriptions read whole', async () => {
  const dir = join(tmp, 'ws')
  mkdirSync(join(dir, '.agents/skills/deploy'), { recursive: true })
  writeFileSync(join(dir, '.agents/skills/deploy/SKILL.md'), '---\nname: deploy\ndescription: >-\n  Ship it\n  to staging.\n---\nbody')
  const cmds = await listAgyCommands(dir)
  assert.deepEqual(cmds[0], { name: 'deploy', description: 'Ship it to staging.', source: 'skill' })
  const names = cmds.map((c) => c.name)
  for (const n of ['compact', 'model', 'effort', 'plan']) assert.ok(names.includes(n), n)
  for (const n of ['exit', 'clear', 'resume', 'fork', 'logout', 'statusline']) assert.ok(!names.includes(n), `no /${n}`)
})

test('agy /compact: a note in the chat, not a prompt', () => {
  const at = '2026-12-08T21:42:34Z'
  const { rows } = chatRows([
    { k: 'user', id: 'u1', at, text: 'hi' },
    { k: 'user', id: 'u2', at, text: '/compact' }
  ])
  assert.deepEqual(rows.at(-1), { k: 'note', id: 'u2', text: 'Conversation compacted' })
})

test('agy features: what is left in the "Not available" list', () => {
  const f = FEATURES.agy
  assert.deepEqual([f.modelMenu, f.compact, f.slashCommands, f.subagentCards, f.usageMeter], [true, true, true, true, true])
  assert.equal(f.autoCompact, false)
  const text = UNSUPPORTED.agy.join('\n')
  assert.match(text, /Remote Control/)
  assert.doesNotMatch(text, /usage meter|Subagents show as tool calls|fixed at start/)
})
