// The session tools' daemon side (daemon/session-tools.mts) on a real Sessions with a fake claude: results and
// proposals that survive a daemon restart, file roots, and the notify limit. The argument checks (shared/session-tools.mts) first.
import { tmp } from './isolate.mts'
import { fakeCli } from './fake-cli.mts'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent } from '../shared/protocol.ts'
import { Limiter, resultArgs } from '../shared/session-tools.mts'
import { rmTmp } from './rm-tmp.mts'

const { Sessions } = await import('../daemon/sessions.mts')
const { SessionTools } = await import('../daemon/session-tools.mts')
const fake = fakeCli(tmp, {})
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const stops: (() => void)[] = []
after(() => {
  for (const f of stops) f()
  return rmTmp(tmp)
})
/** A daemon's sessions with the session tools on top, as runDaemon wires them, with a short notify limit. */
async function daemon() {
  const events: DaemonEvent[] = []
  const emit = (e: DaemonEvent): void => {
    events.push(JSON.parse(JSON.stringify(e)) as DaemonEvent)
  }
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
      noteDelays: [30],
      settleMs: 0
    },
    emit
  )
  await a.load()
  const tools = new SessionTools(a, emit, { notifyEveryMs: 300, listeners: () => 1 })
  const stop = (): void => a.stopAll()
  stops.push(stop)
  return { a, tools, events, stop }
}

// ---- Arguments

test('results arguments', () => {
  assert.throws(() => resultArgs({ title: 't' }, 'r'), /exactly one/)
  assert.throws(() => resultArgs({ url: 'file:///etc/passwd' }, 'r'), /http or https/)
  assert.equal(resultArgs({ url: 'https://example.com/pr/1' }, 'r').title, 'example.com/pr/1')
  const f = resultArgs({ path: 'shots/a.png' }, 'r')
  assert.deepEqual([f.kind, f.media, f.title], ['file', 'image', 'a.png'])
})

test('limiter: once per window, with the time left', () => {
  let t = 0
  const l = new Limiter(30_000, () => t)
  assert.equal(l.take('s'), 0)
  t += 1000
  assert.equal(l.take('s'), 29_000)
})

// ---- Daemon

test('results and proposals survive a daemon restart', async () => {
  const one = await daemon()
  const s = await one.a.start({ dir: repo, prompt: 'go' })
  await one.tools.call(s, 'attach_result', { title: 'Cause', text: 'rounded twice' })
  await one.tools.call(s, 'propose_session', { title: 'Invoice PDF', brief: 'Round once there too.' })
  one.stop()
  // A new daemon on the same state: sessions.json keeps both with the session.
  const two = await daemon()
  const s2 = two.a.find(s.id)!
  assert.deepEqual(s2.results?.map((r) => r.text), ['rounded twice'], 'results kept with the session')
  assert.deepEqual(s2.proposals?.map((p) => p.title), ['Invoice PDF'], 'proposals kept with the session')
  two.stop()
})

test('results: files only from the session’s folders or the temp folder, metadata only; gone when deleted', async () => {
  const { a, tools } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'go' })
  writeFileSync(join(repo, 'shot.png'), 'png')
  const r = (await tools.call(s, 'attach_result', { title: 'Screenshot', path: 'shot.png' })) as { attached: string }
  assert.equal(s.results?.[0]?.path, join(repo, 'shot.png'))
  assert.equal(s.results?.[0]?.size, 3)
  await assert.rejects(() => tools.call(s, 'attach_result', { title: 'x', path: process.execPath }), /only files in this session's folder/)
  await assert.rejects(() => tools.call(s, 'attach_result', { title: 'x', path: 'missing.png' }), /no file/)
  rmSync(join(repo, 'shot.png'))
  const list = (await tools.http(s, ['results'], 'GET', async () => ({}), { app: true })) as { data: { id: string; gone: boolean }[] }
  assert.deepEqual(list.data.map((x) => [x.id, x.gone]), [[r.attached, true]])
  const self = await tools.http(s, ['results', r.attached], 'DELETE', async () => ({}), { app: false, caller: s })
  assert.equal(self?.code, 403, 'only the user dismisses')
  await tools.http(s, ['results', r.attached], 'DELETE', async () => ({}), { app: true })
  assert.equal(s.results?.length, 0)
})

test('notify and open_view go to the apps as events; notify is rate limited; proposals are capped', async () => {
  const { a, tools, events } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'go' })
  assert.deepEqual(await tools.call(s, 'notify', { text: 'Deploy needs your login', level: 'important' }), { sent: 'important' })
  await assert.rejects(() => tools.call(s, 'notify', { text: 'again' }), /one notification per/)
  await tools.call(s, 'open_view', { url: 'http://localhost:5173' })
  await assert.rejects(() => tools.call(s, 'open_view', { url: 'http://x', reload: true }), /exactly one/)
  const ev = events.filter((e) => e.type === 'session-tool').map((e) => (e.type === 'session-tool' ? e.event : null))
  assert.deepEqual(ev.map((e) => e?.tool), ['notify', 'open_view'])
  for (let i = 0; i < 3; i++) await tools.call(s, 'propose_session', { title: `Fix ${i}`, brief: 'Fix the flaky test in shop/cart.test.ts.' })
  await assert.rejects(() => tools.call(s, 'propose_session', { title: 'Four', brief: 'b' }), /at most 3 open proposals/)
  assert.equal(s.proposals?.[0]?.dir, repo)
})
