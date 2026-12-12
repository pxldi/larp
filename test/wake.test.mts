// Turns a background event starts: Monitor events, a finished background command, a scheduled wake-up. Claude Code
// 2.1.345 fires UserPromptSubmit and Stop for each of them, so every Monitor event used to end in "your turn" and a
// desktop notification. The payloads in fixtures/cc345-wake-hooks.jsonl are recorded from the real CLI (fake
// Messages API, throwaway config, paths and ids replaced). The daemon tests run LARP's own hook commands on them.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { RingGap, ringFor } from '../shared/held.mts'
import { turnOrigin } from '../shared/turn-origin.mts'
import { eventsOf, snapOf } from '../shared/manager.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

type Rec = { run: string; event: 'UserPromptSubmit' | 'Stop' | 'Notification'; payload: Record<string, unknown> & { prompt?: string; prompt_id?: string } }
const recs = readFileSync(new URL('./fixtures/cc345-wake-hooks.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Rec)
const ups = (run: string) => recs.filter((r) => r.run === run && r.event === 'UserPromptSubmit')
const stops = (run: string) => recs.filter((r) => r.run === run && r.event === 'Stop')

// ---- Who started a turn ----------------------------------------------------------------------------------------

test('recorded prompts: typed ones are the user’s, Monitor events and finished commands are events', () => {
  const seen = (run: string) =>
    recs
      .filter((r) => r.run === run)
      .reduce<{ stop: string | null; out: string[] }>(
        (acc, r) => {
          if (r.event === 'Stop') return { ...acc, stop: JSON.stringify(r.payload) }
          if (r.event !== 'UserPromptSubmit') return acc
          const o = turnOrigin(JSON.stringify(r.payload), acc.stop)
          return { ...acc, out: [...acc.out, `${o?.origin} ${String(r.payload.prompt).slice(0, 24).replace(/\n/g, ' ')}`] }
        },
        { stop: null, out: [] }
      ).out
  assert.deepEqual(seen('monitor'), [
    'user DEMO-monitor please',
    'event <task-notification> <tas',
    'event <task-notification> <tas',
    'event <task-notification> <tas',
    'event <task-notification> <tas',
    'event <task-notification> <tas',
    'user DEMO-hello thanks'
  ])
  assert.deepEqual(seen('bgbash'), ['user DEMO-bgbash please', 'event <task-notification> <tas', 'user DEMO-bgperm please', 'event <task-notification> <tas'])
  assert.deepEqual(seen('bgperm'), ['user DEMO-bgperm please', 'event <task-notification> <tas'])
  // A wake-up hands UserPromptSubmit only its prompt; the Stop before it lists that prompt as a cron.
  assert.deepEqual(seen('wakeup'), ['user DEMO-wakeup please', 'event look again'])
  assert.deepEqual(seen('wakeslash'), ['user DEMO-wakeslash please', 'event /loop look again'])
  // The autonomous loop's cron holds a sentinel; what fires is the loop's instructions.
  assert.deepEqual(seen('wakeauto'), ['user DEMO-wakeauto please', 'event # Autonomous loop check '])
  const first = ups('monitor')[0].payload
  assert.equal(turnOrigin(JSON.stringify(first))?.id, first.prompt_id)
})

test('a Monitor event and a finished command look the same at the start; both are events', () => {
  const [event, , , , end] = ups('monitor').slice(1).map((r) => String(r.payload.prompt))
  assert.match(event, /<event>tick 1<\/event>/)
  assert.match(end, /<status>completed<\/status>/)
  assert.match(String(stops('monitor')[0].payload.background_tasks && JSON.stringify(stops('monitor')[0].payload.background_tasks)), /"type":"monitor"/)
})

test('without the Stop before it, a wake-up prompt reads as typed; other notes, broken or empty payloads', () => {
  const wake = ups('wakeup')[1].payload
  assert.equal(turnOrigin(JSON.stringify(wake))?.origin, 'user')
  assert.equal(turnOrigin(JSON.stringify(wake), '{"session_crons":[]}')?.origin, 'user')
  assert.equal(turnOrigin(JSON.stringify({ prompt_id: 'p', prompt: '<agent-message from="a1">done</agent-message>' }))?.origin, 'event')
  assert.equal(turnOrigin(JSON.stringify({ prompt_id: 'p', prompt: '<ci-monitor-event>green</ci-monitor-event>' }))?.origin, 'event')
  assert.equal(turnOrigin(JSON.stringify({ prompt_id: 'p', prompt: 'what does <task-notification> mean?' }))?.origin, 'user')
  assert.equal(turnOrigin(JSON.stringify({ prompt: 'hi' }))?.id, null)
  assert.equal(turnOrigin('{"prompt_id":'), null)
  assert.equal(turnOrigin(''), null)
  assert.equal(turnOrigin(null), null)
})

// ---- The ring rule ---------------------------------------------------------------------------------------------

const base: Pick<Session, 'running' | 'status' | 'ask' | 'asking' | 'waitsOn' | 'wake'> = {
  running: true,
  status: 'waiting',
  ask: null,
  asking: null,
  waitsOn: null,
  wake: false
}
const at = (o: Partial<typeof base>) => ({ ...base, ...o })

test('a wake earns no "your turn" unless the setting is on; a prompt it ends on still rings', () => {
  const working = at({ status: 'working' })
  assert.equal(ringFor(working, at({})), 'waiting', 'my turn ended')
  assert.equal(ringFor(working, at({ wake: true })), null, 'a wake ended')
  assert.equal(ringFor(working, at({ wake: true }), true), 'waiting', 'background wake-ups on')
  assert.equal(ringFor(working, at({ status: 'attention', wake: true })), 'attention', 'a wake that asks for a permission')
  const held = at({ waitsOn: { helpers: 0, agents: 1 } })
  assert.equal(ringFor(held, at({ wake: true })), null, 'a wait that ends on a wake')
  assert.equal(ringFor(held, at({})), 'waiting', 'a wait that ends on my turn')
})

test('at most one "your turn" per session a minute; "needs you" always; looking at the app starts afresh', () => {
  const g = new RingGap(60_000)
  assert.equal(g.take('a', 'waiting', 0), true)
  assert.equal(g.take('a', 'waiting', 59_999), false)
  assert.equal(g.take('b', 'waiting', 1000), true, 'another session')
  assert.equal(g.take('a', 'attention', 2000), true)
  assert.equal(g.take('a', 'waiting', 60_000), true)
  g.reset()
  assert.equal(g.take('a', 'waiting', 60_001), true)
})

test('the manager hears of a finished turn of mine, not of a wake', () => {
  const s = (o: Partial<Session>): Session =>
    ({ id: 'a1', key: null, name: 'Watch CI', dir: '/tmp', prompt: null, createdAt: '2026-12-11T09:00:00Z', status: 'working', running: true, remote: null, ...o }) as Session
  const prev = snapOf(s({}))
  assert.deepEqual(eventsOf(prev, s({ status: 'waiting' }), 0).map((e) => e.k), ['finished'])
  assert.deepEqual(eventsOf(prev, s({ status: 'waiting', wake: true }), 0).map((e) => e.k), [])
})

// ---- The daemon, with LARP's hook commands run on the recorded payloads -----------------------------------------

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const rings = (list: Session[]): string[] => list.slice(1).flatMap((s, i) => ringFor(list[i], s) ?? [])
const fake = fakeCli(tmp, { input: '$FAKE_DIR/$LARP_SESSION.in', stay: true })
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  return rmTmp(tmp)
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}

async function daemon(): Promise<{ a: InstanceType<typeof Sessions>; sent: (id: string) => Session[] }> {
  const events: Session[] = []
  const a = new Sessions(
    {
      claude: fake.command,
      remoteControl: false,
      args: fake.args,
      autoCompactWindow: null,
      model: 'opus',
      effort: 'medium',
      accounts: async () => [account],
      git: { branch: async () => null, pr: async () => null },
      settleMs: 0,
      attentionMs: 50
    },
    (e: DaemonEvent) => {
      if (e.type === 'session') events.push(JSON.parse(JSON.stringify(e.session)) as Session)
    }
  )
  running.push(a)
  await a.load()
  return { a, sent: (id) => events.filter((s) => s.id === id) }
}

/** Runs the session's hook for `event` as Claude Code does: the command from its --settings file, the payload on stdin. */
function hook(s: Session, event: string, payload: unknown): void {
  type Hook = { command: string; args?: string[] }
  const settings = JSON.parse(readFileSync(join(STATE, `${s.id}.settings.json`), 'utf8')) as { hooks: Record<string, { hooks: Hook[] }[]> }
  // A hook with args is exec form (Windows): the program itself, no shell.
  for (const h of settings.hooks[event].flatMap((g) => g.hooks))
    if (h.args) execFileSync(h.command, h.args, { input: JSON.stringify(payload) })
    else execFileSync('sh', ['-c', h.command], { input: JSON.stringify(payload) })
}
const typedPrompt = (text: string, id: string) => ({ ...ups('monitor')[0].payload, prompt: text, prompt_id: id })
const monitorEvent = (i: number) => ({ ...ups('monitor')[1].payload, prompt_id: `event-${i}`, prompt: String(ups('monitor')[1].payload.prompt).replace('tick 1', `tick ${i}`) })
const stopWithMonitor = stops('monitor')[0].payload

/** One whole turn: the prompt's hook, then Stop's, each seen by the daemon. */
async function turn(s: Session, prompt: unknown, stop: unknown = stopWithMonitor): Promise<void> {
  hook(s, 'UserPromptSubmit', prompt)
  await until('working', () => s.status === 'working')
  hook(s, 'Stop', stop)
  await until('turn ended', () => s.status === 'waiting')
}

test('ten Monitor events: no "your turn" and no move up the list; my next prompt rings once', async () => {
  const { a, sent } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Watch the ticks' })
  await until('started', () => sent(s.id).length > 0)
  const from = sent(s.id).length
  await turn(s, typedPrompt('DEMO-monitor please', 'mine-1'))
  assert.equal(s.wake, false)
  const top = s.activeAt
  for (let i = 1; i <= 10; i++) await turn(s, monitorEvent(i))
  assert.equal(s.wake, true)
  assert.equal(s.activeAt, top, 'the row stays where my turn put it')
  assert.deepEqual(rings(sent(s.id).slice(from - 1)), ['waiting'], 'only my own turn rang')
  await turn(s, typedPrompt('DEMO-hello thanks', 'mine-2'))
  assert.equal(s.wake, false)
  assert.notEqual(s.activeAt, top)
  assert.deepEqual(rings(sent(s.id).slice(from - 1)), ['waiting', 'waiting'])
})

test('a wake that ends on a permission prompt rings "needs you"; its end after that does not ring', async () => {
  const { a, sent } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Run it in the background' })
  await until('started', () => sent(s.id).length > 0)
  await turn(s, typedPrompt('DEMO-bgperm please', 'mine-1'))
  const from = sent(s.id).length
  // Recorded: the finished command's turn calls Bash, and Claude Code sends Notification for the permission prompt.
  hook(s, 'UserPromptSubmit', ups('bgperm')[1].payload)
  await until('working', () => s.status === 'working')
  hook(s, 'Notification', recs.find((r) => r.event === 'Notification')!.payload)
  await until('asks', () => s.status === 'attention')
  hook(s, 'PreToolUse', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf build/cache' } })
  await until('working again', () => s.status === 'working')
  hook(s, 'Stop', stops('bgbash')[1].payload)
  await until('turn ended', () => s.status === 'waiting')
  assert.deepEqual(rings(sent(s.id).slice(from - 1)), ['attention'])
})

test('a scheduled wake-up does not ring; my prompt queued into a wake does', async () => {
  const { a, sent } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Loop' })
  await until('started', () => sent(s.id).length > 0)
  const [mine, wake] = ups('wakeup')
  const [stop1, stop2] = stops('wakeup')
  await turn(s, mine.payload, stop1.payload)
  const from = sent(s.id).length
  await turn(s, wake.payload, stop2.payload)
  assert.deepEqual(rings(sent(s.id).slice(from - 1)), [], 'the wake-up')
  // A Monitor event starts a turn; I send something while it works. Claude Code takes it into that turn.
  hook(s, 'UserPromptSubmit', monitorEvent(1))
  await until('working', () => s.status === 'working')
  a.say(s, 'and check the logs too')
  hook(s, 'Stop', stopWithMonitor)
  await until('turn ended', () => s.status === 'waiting')
  assert.deepEqual(rings(sent(s.id).slice(from - 1)), ['waiting'], 'my message')
})

test('a turn I started that ends held rings once, when the wait ends, even after a hand-back turn in between', async () => {
  const { a, sent } = await daemon()
  const lead = await a.start({ dir: repo, prompt: 'Ship it' })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'Build the API' })
  await until('started', () => sent(lead.id).length > 0)
  writeFileSync(join(STATE, `${h.id}.status`), 'working')
  await until('helper at work', () => h.status === 'working')
  const from = sent(lead.id).length
  await turn(lead, typedPrompt('Ship v2', 'mine-1'))
  await until('held', () => !!lead.waitsOn)
  // A background agent hands back: a turn Claude Code starts itself, which ends while the helper works on.
  await turn(lead, { ...typedPrompt('<agent-message from="a1b2c3">The build passes.</agent-message>', 'handback-1') })
  await until('held', () => !!lead.waitsOn)
  assert.deepEqual(rings(sent(lead.id).slice(from - 1)), [], 'nothing while it waits')
  // The wait ends while the lead is idle: that is my turn, owed by my prompt.
  a.kill(h)
  await until('wait over', () => !lead.waitsOn)
  assert.equal(lead.wake, false)
  assert.deepEqual(rings(sent(lead.id).slice(from - 1)), ['waiting'])
  // A Monitor event after that is a wake again.
  await turn(lead, monitorEvent(1))
  assert.deepEqual(rings(sent(lead.id).slice(from - 1)), ['waiting'])
})
