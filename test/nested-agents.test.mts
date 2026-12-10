// Agents that a subagent started (a subagent of a subagent), and agents that were stopped. Claude Code writes the
// nested agent's call, its launch receipt and its report into the parent subagent's file, and sets no `finished`
// in the meta of an agent that was stopped. The fixtures follow the record shapes of a Claude Code 2.1.340 session
// in which the main thread stopped a nested background agent with TaskStop.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { endsRun, followAgents, runningAgents } from '../daemon/agents.mts'
import { parseLines } from '../daemon/transcript.mts'
import { background } from '../shared/background.mts'
import { bgItems } from '../shared/bg-panel.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

const DIR = '/home/demo/acme-shop'
const SID = '0a5e0000-0000-4000-8000-00000000ac3e'
const NOW = Date.parse('2026-12-10T16:45:00Z')
const FIXTURES = join(import.meta.dirname, 'fixtures', 'nested-agents')
const sessionDir = (config: string): string => join(config, 'projects', '-home-demo-acme-shop')
const agentLog = (config: string, id: string): string => join(sessionDir(config), SID, 'subagents', `agent-${id}.jsonl`)

/** A copy of the fixtures as a Claude config dir; `edit` changes it before anything reads it. */
function configDir(edit?: (config: string) => void): string {
  const config = mkdtempSync(join(tmpdir(), 'larp-nested-'))
  cpSync(FIXTURES, config, { recursive: true })
  edit?.(config)
  return config
}

/** The `agent` items the daemon sends for the session, as of its first scan. */
async function agentItems(config: string): Promise<TranscriptItem[]> {
  let stop = (): void => {}
  const items = await new Promise<TranscriptItem[]>((ok) => {
    stop = followAgents(DIR, SID, ok, config)
  })
  stop()
  return items
}

const mainItems = (config: string): TranscriptItem[] =>
  parseLines(readFileSync(join(sessionDir(config), `${SID}.jsonl`), 'utf8').split('\n').filter(Boolean))

async function panel(config: string, now = NOW): Promise<Map<string, ReturnType<typeof bgItems>[number]>> {
  const items = [...mainItems(config), ...(await agentItems(config))]
  return new Map(bgItems(items, now).map((b) => [b.title, b]))
}

test('a nested agent stopped by the main thread, a reported one, a foreground one and a running one', async () => {
  const config = configDir()
  try {
    const list = await panel(config)
    assert.equal(list.get('Shop audit')?.status, 'ok')
    assert.equal(list.get('Read the cart')?.status, 'ok')
    assert.equal(list.get('Read the cart')?.background, false)
    // The case from the report: listed as running for an hour and a half after the main thread stopped it.
    const stopped = list.get('Cart totals')
    assert.equal(stopped?.status, 'stopped')
    assert.equal(stopped?.endedAt, Date.parse('2026-12-10T16:23:14.010Z'))
    // Its only end mark is the notification in its parent's file.
    assert.equal(list.get('Coupon rules')?.status, 'ok')
    // Its parent finished first; it goes on.
    assert.equal(list.get('Tax tables')?.status, 'running')
    assert.deepEqual(
      [...list.values()].filter((b) => b.status === 'running').map((b) => b.title),
      ['Tax tables']
    )
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test("the daemon marks a stopped agent from its own transcript, and a reported one from its parent's", async () => {
  const config = configDir()
  try {
    const items = await agentItems(config)
    const by = new Map(items.map((i) => [i.k === 'agent' ? i.description : '', i]))
    assert.deepEqual(
      [...by].map(([d, i]) => [d, i.k === 'agent' && i.finished, i.k === 'agent' && !!i.stopped]).sort(),
      [
        ['Cart totals', true, true],
        ['Coupon rules', true, false],
        ['Read the cart', true, false],
        ['Shop audit', true, false],
        ['Tax tables', false, false]
      ]
    )
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test('an older daemon: the main thread’s TaskStop alone closes the agent in the panel', async () => {
  const config = configDir()
  try {
    const agents = (await agentItems(config)).map((i) =>
      i.k === 'agent' && i.description === 'Cart totals' ? { ...i, finished: false, stopped: undefined } : i
    )
    const list = bgItems([...mainItems(config), ...agents], NOW)
    assert.equal(list.find((b) => b.title === 'Cart totals')?.status, 'stopped')
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test('an agent resumed after its stop runs again', async () => {
  const config = configDir((c) =>
    appendFileSync(
      agentLog(c, 'a2stopped000000bb'),
      JSON.stringify({
        type: 'user',
        isSidechain: true,
        agentId: 'a2stopped000000bb',
        uuid: 'resume-1',
        timestamp: '2026-12-10T16:30:00.000Z',
        message: { role: 'user', content: 'Go on with the totals.' }
      }) +
        '\n' +
        JSON.stringify({
          type: 'assistant',
          isSidechain: true,
          agentId: 'a2stopped000000bb',
          uuid: 'resume-2',
          timestamp: '2026-12-10T16:30:05.000Z',
          message: { role: 'assistant', model: 'claude-demo', content: [{ type: 'tool_use', id: 'toolu_s_grep', name: 'Grep', input: { pattern: 'total' } }] }
        }) +
        '\n'
    )
  )
  try {
    const list = await panel(config)
    assert.equal(list.get('Cart totals')?.status, 'running')
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test('a nested agent without a word for 12 hours ended with an earlier run', async () => {
  const config = configDir()
  try {
    const b = (await panel(config, NOW + 13 * 3_600_000)).get('Tax tables')
    assert.equal(b?.status, 'stopped')
    assert.equal(b?.endedAt, null)
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test("nested agents never count in the session's wait; its own background agent does until it reports", async () => {
  const config = configDir()
  try {
    const main = mainItems(config)
    const agents = await agentItems(config)
    // Before the parent's report: only the parent, though one of its agents still runs.
    const report = main.findIndex((i) => i.k === 'user' && i.text.includes('<task-id>a1parent0000000aa</task-id>'))
    const early = background([...main.slice(0, report), ...agents.filter((a) => a.k === 'agent' && a.description !== 'Shop audit')], NOW)
    assert.deepEqual(
      early.map((b) => b.tool.id),
      ['toolu_main_parent']
    )
    assert.deepEqual(background([...main, ...agents], NOW), [])
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test('the Subagents badge leaves out a stopped agent', async () => {
  const config = configDir((c) => {
    // The badge counts only agents written to in the last 10 minutes.
    const t = new Date()
    for (const id of ['a2stopped000000bb', 'a3noted00000000cc', 'a4running000000dd']) utimesSync(agentLog(c, id), t, t)
  })
  try {
    // The reported one counts too: the badge reads no notifications, and its 10 minutes run out.
    assert.equal(await runningAgents(DIR, SID, config), 2)
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})

test('which records end a run, go on with it, or say nothing', () => {
  const user = (content: unknown, extra = {}) => ({ type: 'user', message: { content }, ...extra })
  assert.equal(endsRun(user([{ type: 'text', text: '[Request interrupted by user]' }])), true)
  assert.equal(endsRun(user('[Request interrupted by user for tool use]')), true)
  assert.equal(endsRun(user([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }])), false)
  assert.equal(endsRun({ type: 'assistant', message: { content: [] } }), false)
  // A child's report in the parent's file, and Claude Code's bookkeeping records.
  assert.equal(endsRun(user('<task-notification>…</task-notification>', { isMeta: true })), null)
  assert.equal(endsRun({ type: 'api-request' }), null)
})
