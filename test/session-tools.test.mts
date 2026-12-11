// The session tools' daemon side (daemon/session-tools.mts) on a real Sessions with a fake claude: results and
// proposals that survive a daemon restart, file roots, the notify limit, and the clean-up of what set_progress and
// wake_me left behind. The argument checks (shared/session-tools.mts) first.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { Limiter, resultArgs } from '../shared/session-tools.mts'

const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { SessionTools } = await import('../daemon/session-tools.mts')
const fake = join(tmp, 'claude')
writeFileSync(fake, '#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n')
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const stops: (() => void)[] = []
after(() => {
  for (const f of stops) f()
  rmSync(tmp, { recursive: true, force: true })
})
/** A daemon's sessions with the session tools on top, as runDaemon wires them, with a short notify limit. */
async function daemon(file = join(tmp, 'wakes.json')) {
  const events: DaemonEvent[] = []
  const emit = (e: DaemonEvent): void => {
    events.push(JSON.parse(JSON.stringify(e)) as DaemonEvent)
  }
  const a = new Sessions(
    {
      claude: fake,
      remoteControl: false,
      args: [],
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
  await tools.load(file)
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

test('what set_progress and wake_me left behind goes at the start: wakes.json, progress and wakes on sessions', async () => {
  const file = join(tmp, 'old-wakes.json')
  const one = await daemon(file)
  const s = await one.a.start({ dir: repo, prompt: 'go' })
  Object.assign(s, { progress: { text: 'tests 1/5', fraction: null, at: '' }, wakes: [{ id: 'w1', why: 'x', due: '', watch: null, state: 'pending' }] })
  one.a.update(s, {})
  one.stop()
  writeFileSync(file, JSON.stringify([{ id: 'w1', session: s.id, why: 'x', due: new Date().toISOString(), when: null, state: 'pending' }]))
  const two = await daemon(file)
  const s2 = two.a.find(s.id)!
  assert.ok(!existsSync(file), 'wakes.json removed')
  assert.ok(!('progress' in s2) && !('wakes' in s2), 'stale fields dropped')
  assert.equal(await two.tools.call(s2, 'notify', { text: 'still works' }).then(() => 'sent'), 'sent')
  two.stop()
  const saved = JSON.parse(readFileSync(join(STATE, 'sessions.json'), 'utf8')) as Session[]
  assert.ok(saved.every((x) => !('progress' in x) && !('wakes' in x)), 'and gone from sessions.json')
})

test('results: files only from the session’s folders or the temp folder, metadata only; gone when deleted', async () => {
  const { a, tools } = await daemon()
  const s = await a.start({ dir: repo, prompt: 'go' })
  writeFileSync(join(repo, 'shot.png'), 'png')
  const r = (await tools.call(s, 'attach_result', { title: 'Screenshot', path: 'shot.png' })) as { attached: string }
  assert.equal(s.results?.[0]?.path, join(repo, 'shot.png'))
  assert.equal(s.results?.[0]?.size, 3)
  await assert.rejects(() => tools.call(s, 'attach_result', { title: 'x', path: '/etc/hostname' }), /only files in this session's folder/)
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
