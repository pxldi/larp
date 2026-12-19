// A session whose turn ended while work it started goes on: a lead with helpers at work, a session with a background
// agent that reports back. The daemon runs a fake claude; the status files and the transcript stand in for Claude
// Code's hooks and records (shaped like 2.1.340's). What the sidebar shows comes from groupOf, the "your turn"
// notification from the session updates the daemon sends.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { backgroundOf, ringFor } from '../shared/held.mts'
import { groupOf, labelOf } from '../src/renderer/src/lib/session.ts'
import { transcriptPath } from '../daemon/transcript.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
/** The desktop notifications a run of updates rings, in order. */
const rings = (list: Session[]): string[] => list.slice(1).flatMap((s, i) => ringFor(list[i], s) ?? [])
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
// Takes what is typed into it and nothing else; the test writes its status and transcript. It dies on its own,
// as a CLI that crashes, once <id>.die exists.
const fake = fakeCli(tmp, {
  input: '$FAKE_DIR/$LARP_SESSION.in',
  dieWhen: { file: '$FAKE_DIR/$LARP_SESSION.die', out: 'Error: lost the connection\n', code: 3 }
})
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const config = join(tmp, 'claude-config')
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: config }
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  return rmTmp(tmp)
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const read = (f: string): string => (existsSync(f) ? readFileSync(f, 'utf8') : '')
const typed = (id: string): string => read(join(process.env.FAKE_DIR!, `${id}.in`))
const status = (id: string, st: string) => writeFileSync(join(STATE, `${id}.status`), st)

/** A daemon, and every update it sent, as the app received it (a copy at the time). */
async function daemon(agentGraceMs = 300): Promise<{ a: InstanceType<typeof Sessions>; sent: (id: string) => Session[] }> {
  const events: Session[] = []
  const a = new Sessions(
    {
      claude: fake.command,
      useCustomClaudeExecutable: true,
      remoteControl: false,
      args: fake.args,
      autoCompactWindow: null,
      model: 'opus',
      effort: 'medium',
      accounts: async () => [account],
      git: { branch: async () => null, pr: async () => null },
      noteDelays: [30, 150, 400],
      settleMs: 0,
      attentionMs: 50,
      agentGraceMs
    },
    (e: DaemonEvent) => {
      if (e.type === 'session') events.push(JSON.parse(JSON.stringify(e.session)) as Session)
    }
  )
  running.push(a)
  await a.load()
  return { a, sent: (id) => events.filter((s) => s.id === id) }
}

// ---- Transcript records, as Claude Code 2.1.340 writes them -------------------------------------------------

const line = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, timestamp: new Date().toISOString(), ...r })
const prompt = (text: string) => line({ type: 'user', uuid: `u-${text.length}`, promptSource: 'typed', message: { role: 'user', content: text } })
const call = (id: string, name: string, input: Record<string, unknown>) =>
  line({ type: 'assistant', uuid: `a-${id}`, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const launched = (id: string, agentId: string) =>
  line({
    type: 'user',
    uuid: `r-${id}`,
    message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] },
    toolUseResult: { isAsync: true, status: 'async_launched', agentId }
  })
const bashInBackground = (id: string, task: string) =>
  line({
    type: 'user',
    uuid: `r-${id}`,
    message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: `Command running in background with ID: ${task}. Output is being written to: /tmp/x` }] },
    toolUseResult: { backgroundTaskId: task }
  })
const result = (id: string, text: string) =>
  line({ type: 'user', uuid: `r-${id}`, message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: text }] } })
const reply = (text: string) =>
  line({ type: 'assistant', uuid: `m-${text.length}`, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] } })
const turnEnd = (pending: number) =>
  line({ type: 'system', subtype: 'turn_duration', uuid: `t-${Math.random()}`, durationMs: 3850, messageCount: 12, pendingBackgroundAgentCount: pending })
const notification = (task: string, use: string, summary = 'Agent "Check the build" completed') =>
  line({
    type: 'user',
    uuid: `n-${task}`,
    promptSource: 'system',
    origin: { kind: 'task-notification' },
    message: {
      role: 'user',
      content: `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${use}</tool-use-id>\n<status>completed</status>\n<summary>${summary}</summary>\n</task-notification>`
    }
  })
function transcript(s: Session, ...lines: string[]): void {
  const path = transcriptPath(s.dir, s.id, s.configDir)
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, lines.join('\n') + '\n')
}

// ---- Helpers --------------------------------------------------------------------------------------------------

test('a lead whose turn ended while its helper works waits on it, not on me, until the report is in and done', async () => {
  const { a, sent } = await daemon()
  const lead = await a.start({ dir: repo, prompt: 'Ship v2' })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'Build the API' })
  status(h.id, 'working')
  await until('helper at work', () => h.status === 'working')
  status(lead.id, 'working')
  await until('lead at work', () => lead.status === 'working')
  const from = sent(lead.id).length

  // The lead ends its turn: its helper works on and will report back.
  status(lead.id, 'waiting')
  await until('lead done with its turn', () => lead.status === 'waiting')
  assert.equal(groupOf(lead), 'held')
  assert.deepEqual(lead.waitsOn, { helpers: 1, agents: 0 })

  // The helper ends its turn. Its report is read, typed into the lead, and the lead starts on it.
  status(h.id, 'waiting')
  await until('report typed into the lead', () => typed(lead.id).includes('finished its turn'))
  await sleep(100)
  assert.equal(groupOf(lead), 'held', 'typed in, not started on yet: still on its way')
  status(lead.id, 'working')
  await until('lead works on the report', () => groupOf(lead) === 'working')
  assert.ok(
    sent(lead.id).slice(from).every((s) => groupOf(s) !== 'waiting'),
    `never "your turn" on the way: ${sent(lead.id).slice(from).map(groupOf).join(', ')}`
  )

  // Its turn on the report ends: nothing left to wait for.
  status(lead.id, 'waiting')
  await until('your turn', () => groupOf(lead) === 'waiting')
  assert.equal(lead.waitsOn ?? null, null)
  assert.deepEqual(rings(sent(lead.id).slice(from - 1)), ['waiting'], 'one "your turn", at the end')
})

test('a turn that ends with a helper at work does not move the lead up the list; the end of the wait does', async () => {
  const { a } = await daemon()
  const lead = await a.start({ dir: repo, prompt: 'Ship v2' })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'Build the API' })
  status(h.id, 'working')
  status(lead.id, 'working')
  await until('both at work', () => lead.status === 'working' && h.status === 'working')
  transcript(lead, prompt('Ship v2'))
  await until('the daemon follows the lead', () => lead.activeAt != null)
  const before = lead.activeAt

  // The turn ends, by the Stop hook and by the transcript's turn record: neither moves the row.
  status(lead.id, 'waiting')
  await until('held', () => groupOf(lead) === 'held')
  transcript(lead, reply('Started the helper.'), turnEnd(0))
  await sleep(500)
  assert.equal(lead.activeAt, before, 'a held turn end moves nothing')

  // The wait ends with the turn mine: now the row moves.
  const end = Date.now()
  a.archiveHelper(h, true, 'the user dropped it')
  await until('your turn', () => groupOf(lead) === 'waiting', 1000)
  assert.ok(Date.parse(lead.activeAt!) >= end, `moved up when the wait ended: ${lead.activeAt}`)
})

test('a lead waits on every helper at work', async () => {
  const { a } = await daemon()
  const lead = await a.start({ dir: repo })
  const one = await a.start({ dir: repo, parent: lead.id, prompt: 'one' })
  const two = await a.start({ dir: repo, parent: lead.id, prompt: 'two' })
  assert.ok(one.running && two.running)
  status(one.id, 'working')
  status(two.id, 'working')
  status(lead.id, 'waiting')
  await until('lead waits on both', () => lead.waitsOn?.helpers === 2)
  assert.equal(groupOf(lead), 'held')
})

test('a stopped or archived helper ends the wait at once', async () => {
  const { a } = await daemon()
  const lead = await a.start({ dir: repo })
  const one = await a.start({ dir: repo, parent: lead.id, prompt: 'one' })
  const two = await a.start({ dir: repo, parent: lead.id, prompt: 'two' })
  status(one.id, 'working')
  status(two.id, 'working')
  status(lead.id, 'waiting')
  await until('lead waits on two helpers', () => lead.waitsOn?.helpers === 2)
  a.kill(one)
  await until('one stopped', () => !one.running)
  assert.deepEqual(lead.waitsOn, { helpers: 1, agents: 0 })
  a.archiveHelper(two, true, 'the user dropped it')
  await until('your turn', () => groupOf(lead) === 'waiting', 1000)
})

test('a prompt that needs me wins over the wait', async () => {
  const { a } = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
  status(h.id, 'working')
  status(lead.id, 'waiting')
  await until('held', () => groupOf(lead) === 'held')
  status(lead.id, 'attention')
  await until('needs me', () => groupOf(lead) === 'attention')
  assert.equal(lead.waitsOn ?? null, null)
})

test('a helper that crashes or asks its lead keeps the lead waiting until the lead takes the note', async () => {
  for (const how of ['crash', 'ask'] as const) {
    const { a, sent } = await daemon()
    const lead = await a.start({ dir: repo })
    const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
    status(h.id, 'working')
    status(lead.id, 'working')
    await until('lead at work', () => lead.status === 'working' && h.status === 'working')
    const from = sent(lead.id).length
    status(lead.id, 'waiting')
    await until('held', () => groupOf(lead) === 'held')
    if (how === 'crash') writeFileSync(join(process.env.FAKE_DIR!, `${h.id}.die`), '')
    else a.ask(h, 'Postgres or SQLite?', null)
    await until(`${how}: note typed into the lead`, () => typed(lead.id).includes(how === 'crash' ? 'lost the connection' : 'Postgres or SQLite?'))
    await sleep(100)
    assert.equal(groupOf(lead), 'held', `${how}: the note is on its way`)
    status(lead.id, 'working')
    await until('lead works on the note', () => groupOf(lead) === 'working')
    // It ends its turn; the helper is gone, or waits for the lead's answer.
    status(lead.id, 'waiting')
    await until(`${how}: your turn`, () => groupOf(lead) === 'waiting')
    assert.deepEqual(rings(sent(lead.id).slice(from - 1)), ['waiting'], `${how}: one "your turn", at the end: ${sent(lead.id).slice(from - 1).map(groupOf).join(', ')}`)
  }
})

// ---- Background agents ------------------------------------------------------------------------------------------

test('a session whose turn ended with a background agent at work waits on it; its report ends the wait', async () => {
  const { a, sent } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Check the build in the background' })
  status(s.id, 'working')
  await until('working', () => s.status === 'working')
  transcript(
    s,
    prompt('Check the build in the background'),
    call('toolu_agent', 'Agent', { description: 'Check the build', subagent_type: 'general-purpose', run_in_background: true, prompt: 'Run the build.' }),
    launched('toolu_agent', 'a1b2c3'),
    call('toolu_dev', 'Bash', { command: 'npm run dev', run_in_background: true }),
    bashInBackground('toolu_dev', 'bdev1'),
    reply('Started both.'),
    turnEnd(1)
  )
  // Once the daemon follows the transcript (it finds it within a second or two), a turn end is a wait at once.
  status(s.id, 'waiting')
  await until('waits on the agent', () => groupOf(s) === 'held')
  status(s.id, 'working')
  await until('working again', () => groupOf(s) === 'working')
  const from = sent(s.id).length
  status(s.id, 'waiting')
  await until('waits on the agent', () => groupOf(s) === 'held')
  assert.deepEqual(s.waitsOn, { helpers: 0, agents: 1 }, 'the dev server in the background is no wait')

  // The agent's report starts a turn (a hand-back the parser drops), that turn ends, then the notification comes.
  status(s.id, 'working')
  await until('works on the report', () => groupOf(s) === 'working')
  transcript(s, reply('The build passes.'), turnEnd(1))
  status(s.id, 'waiting')
  await until('turn ended', () => s.status === 'waiting')
  transcript(s, notification('a1b2c3', 'toolu_agent'))
  await until('your turn', () => groupOf(s) === 'waiting')
  const seen = sent(s.id).slice(from).map(groupOf)
  assert.ok(!seen.slice(0, seen.lastIndexOf('held')).includes('waiting'), `no "your turn" before the report: ${seen.join(', ')}`)
  assert.deepEqual(rings(sent(s.id).slice(from - 1)), ['waiting'], 'one "your turn", once the report is in')
})

test('a background agent stopped with TaskStop ends the wait at once', async () => {
  // A report would end the wait only after 5 s; a stop ends it well before.
  const { a } = await daemon(5000)
  const s = await a.start({ dir: repo, prompt: 'go' })
  status(s.id, 'working')
  transcript(
    s,
    prompt('go'),
    call('toolu_a', 'Agent', { description: 'Look around', run_in_background: true }),
    launched('toolu_a', 'agent9'),
    reply('Started it.'),
    turnEnd(1)
  )
  status(s.id, 'waiting')
  await until('waits on the agent', () => groupOf(s) === 'held')
  status(s.id, 'working')
  transcript(s, prompt('Stop it.'), call('toolu_stop', 'TaskStop', { task_id: 'agent9' }), result('toolu_stop', 'Successfully stopped task: agent9'), reply('Stopped.'), turnEnd(0))
  await sleep(150)
  status(s.id, 'waiting')
  await until('your turn', () => groupOf(s) === 'waiting', 3000)
})

test('an agent that waits on its own background work keeps the session waiting; a command alone does not', async () => {
  const { a } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'go' })
  status(s.id, 'working')
  transcript(
    s,
    prompt('go'),
    call('toolu_a', 'Agent', { description: 'Build', run_in_background: true }),
    launched('toolu_a', 'agent7'),
    call('toolu_dev', 'Bash', { command: 'npm run dev', run_in_background: true }),
    bashInBackground('toolu_dev', 'bdev7'),
    reply('Started both.'),
    turnEnd(1)
  )
  status(s.id, 'waiting')
  await until('waits on the agent', () => groupOf(s) === 'held')
  transcript(s, notification('agent7', 'toolu_a', 'Agent "Build" is waiting on its own background work'))
  await sleep(2500)
  assert.equal(groupOf(s), 'held', 'it only paused')
  transcript(s, notification('agent7', 'toolu_other'))
  await until('your turn', () => groupOf(s) === 'waiting')
  assert.equal(backgroundOf(s), 1, 'the dev server still runs')
  assert.equal(labelOf(s), 'your turn, 1 background task running')
})

test('an agent from before a restart is no wait: it died with that process', async () => {
  const { a } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'old' })
  const old = new Date(Date.now() - 60_000).toISOString()
  transcript(
    s,
    JSON.stringify({ type: 'assistant', uuid: 'old-a', isSidechain: false, timestamp: old, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_old', name: 'Agent', input: { run_in_background: true } }] } }),
    JSON.stringify({
      type: 'user',
      uuid: 'old-r',
      isSidechain: false,
      timestamp: old,
      message: { role: 'user', content: [{ tool_use_id: 'toolu_old', type: 'tool_result', content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] },
      toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'old1' }
    }),
    turnEnd(1)
  )
  status(s.id, 'waiting')
  await until('turn ended', () => s.status === 'waiting')
  await sleep(2000)
  assert.equal(groupOf(s), 'waiting')
  // One this process started counts: the transcript was read.
  transcript(s, call('toolu_new', 'Agent', { run_in_background: true }), launched('toolu_new', 'new1'), turnEnd(1))
  await until('the new agent counts', () => s.waitsOn?.agents === 1)
  assert.deepEqual(s.waitsOn, { helpers: 0, agents: 1 })
})

// ---- A helper that waits for the user ---------------------------------------------------------------------------

test('a helper that needs the user keeps its lead held and named there; only the helper rings', async () => {
  for (const how of ['prompt', 'gate'] as const) {
    const { a, sent } = await daemon()
    const lead = await a.start({ dir: repo })
    const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
    status(h.id, 'working')
    status(lead.id, 'working')
    await until('both at work', () => lead.status === 'working' && h.status === 'working')
    const from = sent(lead.id).length
    const fromH = sent(h.id).length
    status(lead.id, 'waiting')
    await until('held', () => groupOf(lead) === 'held')

    // The helper stops on a prompt in its own pane, or at a gate. Its lead hears of it and tells the user.
    if (how === 'prompt') status(h.id, 'attention')
    else a.ask(h, 'May I push?', 'push')
    await until(`${how}: helper needs me`, () => groupOf(h) === 'attention')
    await until(`${how}: note typed into the lead`, () => typed(lead.id).includes(how === 'prompt' ? 'waits for the user' : 'May I push?'))
    status(lead.id, 'working')
    await until(`${how}: lead works on the note`, () => groupOf(lead) === 'working')
    await sleep(200)
    if (how === 'gate') assert.deepEqual(rings(sent(h.id).slice(fromH - 1)), [], 'gate: no ring while the lead may still open it')
    status(lead.id, 'waiting')
    await until(`${how}: lead done`, () => lead.status === 'waiting')
    await sleep(300)
    assert.equal(groupOf(lead), 'held', `${how}: the helper is where the user acts`)
    assert.deepEqual(lead.waitsOn, { helpers: 1, agents: 0, needs: [h.key ?? h.name] })
    assert.equal(labelOf(lead), `helper needs you: ${h.key ?? h.name}`)
    assert.deepEqual(rings(sent(lead.id).slice(from - 1)), [], `${how}: no ring for the lead: ${sent(lead.id).slice(from - 1).map(groupOf).join(', ')}`)
    assert.deepEqual(rings(sent(h.id).slice(fromH - 1)), ['attention'], `${how}: one "needs you" for the helper`)

    // The user answers the helper; it works on, and the lead's wait names no one.
    if (how === 'prompt') status(h.id, 'working')
    else a.answer(h, 'go')
    await until(`${how}: no one needs me`, () => groupOf(h) !== 'attention' && !lead.waitsOn?.needs)
    assert.equal(groupOf(lead), 'held')
  }
})

test('a lead whose own turn ends on a prompt needs the user, whatever its helper waits for', async () => {
  const { a } = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
  status(h.id, 'attention')
  status(lead.id, 'waiting')
  await until('held on the helper', () => lead.waitsOn?.needs?.length === 1)
  status(lead.id, 'attention')
  await until('the lead needs me too', () => groupOf(lead) === 'attention')
  assert.equal(groupOf(h), 'attention')
})

test('a gate the lead opens in its turn rings nothing', async () => {
  const { a, sent } = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
  status(h.id, 'working')
  status(lead.id, 'waiting')
  await until('held', () => groupOf(lead) === 'held')
  const fromH = sent(h.id).length
  a.ask(h, 'May I push?', 'push')
  await until('note typed into the lead', () => typed(lead.id).includes('May I push?'))
  status(lead.id, 'working')
  await until('lead works on the note', () => groupOf(lead) === 'working')
  // A standing approval covers it: the lead answers the helper itself.
  a.answer(h, 'The gate "push" is open for one run.')
  status(lead.id, 'waiting')
  await until('lead done', () => lead.status === 'waiting')
  await sleep(300)
  assert.deepEqual(rings(sent(h.id).slice(fromH - 1)), [])
  assert.equal(h.asking?.leadDone ?? false, false)
})

test('a gate whose lead is stopped goes to the user at once', async () => {
  const { a, sent } = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
  status(h.id, 'working')
  await until('helper at work', () => h.status === 'working')
  a.kill(lead)
  await until('lead stopped', () => !lead.running)
  const fromH = sent(h.id).length
  a.ask(h, 'May I push?', 'push')
  await until('the go is mine', () => !!h.asking?.leadDone)
  assert.deepEqual(rings(sent(h.id).slice(fromH - 1)), ['attention'])
})
