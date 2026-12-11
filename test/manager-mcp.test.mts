// The manager end to end through the daemon's socket and the LARP MCP server: only the manager is offered its tools,
// and it gets no others; its calls work, other sessions' do not; the app cannot make a second manager.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { DaemonConfig, Session } from '../shared/protocol.ts'
import { MANAGER_NAMES } from '../daemon/manager-mcp.mts'

const fake = join(tmp, 'claude')
writeFileSync(fake, '#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n')
chmodSync(fake, 0o755)
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
writeFileSync(
  join(tmp, 'config', 'larp', 'config.json'),
  JSON.stringify({ claude: fake, remoteControl: false, taskList: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(tmp, 'claude-config') }] })
)
const repo = join(tmp, 'repo')
mkdirSync(join(repo, '.git'), { recursive: true })
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')

const children: ReturnType<typeof spawn>[] = []
after(() => {
  for (const c of children) c.kill()
  rmSync(tmp, { recursive: true, force: true })
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
function api<T>(method: string, path: string, body?: unknown, caller?: string): Promise<{ code: number; data: T }> {
  return new Promise((ok, fail) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(caller ? { 'x-larp-caller': caller } : {}) }
    const req = request({ socketPath: SOCKET, method, path, headers }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => ok({ code: res.statusCode ?? 0, data: (raw ? JSON.parse(raw) : {}) as T }))
    })
    req.on('error', fail)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
async function until(what: string, ok: () => Promise<boolean> | boolean, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ok()) return
  throw new Error(`timed out: ${what}`)
}
type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string }[] } }
function mcp(session: string): (method: string, params?: unknown) => Promise<Reply> {
  const p = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '..', 'daemon', 'cli.mts'), 'mcp'], {
    env: { ...process.env, LARP_SOCKET: SOCKET, LARP_SESSION: session },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  children.push(p)
  const waiting = new Map<number, (m: Reply) => void>()
  let buf = ''
  p.stdout!.on('data', (d) => {
    buf += d
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
      const m = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      waiting.get(m.id)?.(m)
    }
  })
  let n = 0
  return (method, params) =>
    new Promise((ok) => {
      const id = ++n
      waiting.set(id, ok)
      p.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
}

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))

test('config: the manager is off by default; on makes one manager, the app cannot make another', async () => {
  const c = (await api<DaemonConfig>('GET', '/config')).data
  assert.equal(c.manager.on, false)
  assert.equal(c.manager.model, 'opus')
  assert.equal(c.manager.effort, 'medium')
  assert.equal((await api<Session[]>('GET', '/sessions')).data.filter((s) => s.manager).length, 0)
  const bad = await api<{ error: string }>('PATCH', '/config', { manager: { effort: 'huge' } })
  assert.equal(bad.code, 400)
  const on = await api<DaemonConfig>('PATCH', '/config', { manager: { on: true } })
  assert.equal(on.data.manager.on, true)
  await until('manager', async () => (await api<Session[]>('GET', '/sessions')).data.some((s) => s.manager && s.running))
  const sneaky = (await api<Session>('POST', '/sessions', { dir: repo, name: 'Fake manager', manager: true })).data
  assert.equal(sneaky.manager, undefined)
  assert.equal((await api<Session[]>('GET', '/sessions')).data.filter((s) => s.manager).length, 1)
})

test('mcp: the manager lists its tools and no others; other sessions do not get them', async () => {
  const all = (await api<Session[]>('GET', '/sessions')).data
  const mgr = all.find((s) => s.manager)!
  const plain = all.find((s) => !s.manager)!
  const rpcM = mcp(mgr.id)
  const rpcP = mcp(plain.id)
  for (const r of [rpcM, rpcP]) await r('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const names = async (r: typeof rpcM) => (await r('tools/list')).result!.tools!.map((t) => t.name)
  assert.deepEqual((await names(rpcM)).sort(), [...MANAGER_NAMES].sort())
  const plainNames = await names(rpcP)
  for (const n of ['inbox', 'propose', 'notes', 'session_facts']) assert.ok(!plainNames.includes(n), n)

  const call = async (r: typeof rpcM, name: string, args: Record<string, unknown> = {}) => (await r('tools/call', { name, arguments: args })).result!
  // Its own tools work.
  assert.match((await call(rpcM, 'inbox')).content[0].text, /"waiting": 0/)
  assert.ok(!(await call(rpcM, 'notes', { text: '# Notes\n- Fix login: PR #12' })).isError)
  assert.match((await call(rpcM, 'notes')).content[0].text, /PR #12/)
  const p = await call(rpcM, 'propose', { action: 'open', title: 'Look at this', session: plain.id })
  assert.ok(!p.isError, p.content[0].text)
  // `sessions` leaves the manager out.
  assert.ok(!(await call(rpcM, 'sessions')).content[0].text.includes(mgr.id))
  // What it does not have is refused, also through the session tools' path.
  for (const n of ['start_helper', 'attach_result', 'propose_session', 'archive_self', 'review_get']) {
    const r = await call(rpcM, n, { title: 'x', dir: repo, prompt: 'x' })
    assert.ok(r.isError, n)
    assert.match(r.content[0].text, /not available to the manager/)
  }
  // Another session cannot use the manager's tools, nor its routes.
  assert.ok((await call(rpcP, 'inbox')).isError)
  assert.equal((await api('GET', '/manager/notes', undefined, plain.id)).code, 403)
  // Only the app runs a proposal or asks for a brief.
  assert.equal((await api('POST', '/manager/brief', {}, mgr.id)).code, 403)
})
