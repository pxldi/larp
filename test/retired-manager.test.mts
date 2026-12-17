import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { DaemonConfig, Session } from '../shared/protocol.ts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

const { STATE, SOCKET } = await import('../daemon/state.mts')
const config = join(tmp, 'config', 'larp', 'config.json')
const registry = join(STATE, 'sessions.json')
const notes = join(STATE, 'manager', 'notes.md')
const log = join(tmp, 'launches.log')
const fake = fakeCli(tmp, { argsLine: log })
const managerConfig = { on: true, level: 'auto', name: 'Old Manager' }
const dir = join(tmp, 'project')
const base = { key: null, dir, createdAt: '2026-12-12T10:00:00Z', status: 'working', running: true, remote: null }
const lead = { ...base, id: 'old-lead', name: 'Lead', prompt: 'Continue the work' }
const retired = { ...base, id: 'old-manager', name: 'Old Manager', dir: join(STATE, 'manager'), manager: true, prompt: null }

function api<T>(method: string, path: string, data?: unknown): Promise<{ code: number; body: T }> {
  return new Promise((ok, reject) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
      let body = ''
      res.on('data', (chunk) => (body += chunk))
      res.on('end', () => ok({ code: res.statusCode ?? 0, body: JSON.parse(body) as T }))
    })
    req.on('error', reject)
    req.end(data === undefined ? undefined : JSON.stringify(data))
  })
}

const saved = (): { id: string; running: boolean }[] => JSON.parse(readFileSync(registry, 'utf8'))

async function until<T>(check: () => T | undefined | Promise<T | undefined>, timeout = 5000): Promise<T> {
  for (const end = Date.now() + timeout; Date.now() < end; ) {
    const result = await check()
    if (result !== undefined) return result
    await new Promise((done) => setTimeout(done, 20))
  }
  throw new Error(`timed out waiting for ${check}`)
}

test('legacy Manager sessions stay on disk and ordinary sessions resume', async (t) => {
  mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
  mkdirSync(join(STATE, 'manager'), { recursive: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(config, JSON.stringify({ claude: fake.command, args: fake.args, remoteControl: false, taskList: false, autoTitles: false, manager: managerConfig }))
  writeFileSync(registry, JSON.stringify([retired, lead]))
  writeFileSync(notes, 'Saved Manager notes\n')

  // Stop the daemon before removing the directory. It can still save state after the last assertion.
  const daemon = spawn(process.execPath, [join(import.meta.dirname, '..', 'daemon', 'cli.mts'), 'daemon'], {
    stdio: ['ignore', 'ignore', 'inherit']
  })
  const exited = once(daemon, 'exit')
  t.after(async () => {
    daemon.kill()
    await exited
  })
  const list = await until(() => {
    assert.equal(daemon.exitCode, null, 'daemon exited during startup')
    return api<Session[]>('GET', '/sessions').catch((err) => {
      if (err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') throw err
      return undefined
    })
  }, 20_000)
  assert.deepEqual(list.body.map((s) => [s.id, s.running]), [[lead.id, true]])
  const launches = await until(() => (existsSync(log) ? readFileSync(log, 'utf8') || undefined : undefined))
  assert.match(launches, /--resume old-lead/)
  assert.doesNotMatch(launches, /old-manager/)
  assert.equal((await api('POST', '/sessions/old-manager/resume')).code, 404)
  assert.equal((await api('POST', '/manager/brief')).code, 404)
  assert.equal((await api('POST', '/sessions', { dir, rule: { id: 'autoStart' } })).code, 400)

  const patch = await api<DaemonConfig>('PATCH', '/config', { autoTitles: true })
  assert.equal(patch.code, 200)
  assert.equal('manager' in patch.body, false)
  const start = await api<Session>('POST', '/sessions', { dir, name: 'New lead' })
  assert.equal(start.code, 201)
  await until(() => readFileSync(log, 'utf8').includes(`--session-id ${start.body.id}`) || undefined)
  await until(() => saved().find((s) => s.id === start.body.id))
  assert.deepEqual(saved().find((s) => s.id === retired.id), { ...retired, running: false })
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')).manager, managerConfig)
  assert.equal(readFileSync(notes, 'utf8'), 'Saved Manager notes\n')
})

after(() => rmTmp(tmp))
