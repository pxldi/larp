// A removed session must not come back. The daemon removed a running session, its CLI exited a moment later, and
// that exit sent the session out again: every app put it back in the sidebar, where the daemon no longer knew it.
// Then what the app keeps of the daemon's list: a late update, a missed removal, a 404.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { SessionMirror, unknownSession } from '../shared/session-mirror.mts'

const { Sessions, STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
// Like the real CLI, the fake takes a while to exit after the hangup: long enough for the removal to finish first.
const fake = join(tmp, 'claude')
writeFileSync(fake, `#!/bin/sh\ntrap 'sleep 0.3; exit 0' HUP TERM\nwhile :; do sleep 0.05; done\n`)
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('daemon: no event about a session after its removal, also when its CLI exits later', async () => {
  const events: DaemonEvent[] = []
  const a = new Sessions(
    {
      claude: fake,
      remoteControl: false,
      args: [],
      autoCompactWindow: 250_000,
      model: 'opus',
      effort: 'medium',
      accounts: async () => [account],
      git: { branch: async () => null, pr: async () => null },
      settleMs: 0
    },
    (e) => events.push(e)
  )
  running.push(a)
  await a.load()
  const s = await a.start({ dir: repo, prompt: 'Velox-Artifact Updater' })
  assert.ok(s.running)
  await sleep(200)
  await a.remove(s)
  // The fake needs 300 ms after the hangup; wait for it and a little more.
  await sleep(900)
  const at = events.findIndex((e) => e.type === 'removed' && e.id === s.id)
  assert.ok(at >= 0, 'removed was sent')
  const late = events.slice(at + 1).filter((e) => e.type === 'session' && e.session.id === s.id)
  assert.deepEqual(late, [], 'an update after the removal puts the session back in every app')
  assert.equal(a.find(s.id), undefined)
})

const session = (id: string, p: Partial<Session> = {}): Session => ({ id, name: id, status: 'waiting', running: false, ...p }) as Session

test('mirror: an update after the removal is dropped, the removal goes through', () => {
  const m = new SessionMirror()
  assert.equal(m.apply({ type: 'session', session: session('a', { running: true }) }), true)
  assert.equal(m.apply({ type: 'removed', id: 'a' }), true)
  assert.equal(m.apply({ type: 'session', session: session('a') }), false, 'the late exit of a removed session')
  assert.equal(m.known.has('a'), false)
  assert.equal(m.apply({ type: 'session', session: session('b') }), true)
  assert.equal(m.known.has('b'), true)
})

test('mirror: the daemon list drops what it misses and keeps what came while it was asked for', () => {
  const m = new SessionMirror()
  m.apply({ type: 'session', session: session('ghost') })
  m.apply({ type: 'session', session: session('live') })
  const before = m.snapshot()
  // While GET /sessions runs: a new session starts, and live is removed.
  m.apply({ type: 'session', session: session('new') })
  m.apply({ type: 'removed', id: 'live' })
  m.apply({ type: 'session', session: session('kept', { status: 'working' }) })
  const stale = m.sync([session('live'), session('kept', { status: 'new' })], before)
  assert.deepEqual(stale, ['ghost'])
  assert.deepEqual([...m.known.keys()].sort(), ['kept', 'new'], 'live stays removed, new stays')
  assert.equal(m.known.get('kept')?.status, 'working', 'the update is newer than the list')
  // Boot: no ids from before, nothing to drop, the list fills the mirror.
  const fresh = new SessionMirror()
  assert.deepEqual(fresh.sync([session('x')], fresh.snapshot()), [])
  assert.deepEqual([...fresh.known.keys()], ['x'])
})

test('unknown session: the daemon\'s 404 for an id it does not have', () => {
  const e404 = Object.assign(new Error('no such session'), { status: 404 })
  assert.equal(unknownSession(e404), true)
  assert.equal(unknownSession(Object.assign(new Error('not found'), { status: 404 })), false, 'a route that does not exist')
  assert.equal(unknownSession(Object.assign(new Error('no such session'), { status: 400 })), false)
  assert.equal(unknownSession(new Error('daemon timeout')), false)
  assert.equal(unknownSession(null), false)
})
