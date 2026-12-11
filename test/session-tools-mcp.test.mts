// The session tools end to end: the daemon on its socket and the LARP MCP server as a session's CLI starts it. The
// tools are listed unless turned off, act on the calling session only, and reach the apps as session updates or
// session-tool events.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import WebSocket from 'ws'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { SESSION_TOOL_NAMES } from '../shared/session-tools.mts'

const fake = join(tmp, 'claude')
writeFileSync(fake, '#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n')
chmodSync(fake, 0o755)
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
writeFileSync(join(tmp, 'config', 'larp', 'config.json'), JSON.stringify({ claude: fake, remoteControl: false, taskList: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(tmp, 'claude-config') }] }))
const repo = join(tmp, 'repo')
mkdirSync(join(repo, '.git'), { recursive: true })
writeFileSync(join(repo, 'shot.png'), 'png')
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')
const { SESSION_TOOLS } = await import('../daemon/mcp-session-tools.mts')

const children: ReturnType<typeof spawn>[] = []
const sockets: WebSocket[] = []
after(() => {
  for (const c of children) c.kill()
  for (const w of sockets) w.close()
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
const get = async (id: string): Promise<Session> => (await api<Session>('GET', `/sessions/${id}`)).data
async function until(what: string, ok: () => Promise<boolean> | boolean, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ok()) return
  throw new Error(`timed out: ${what}`)
}

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; description: string; inputSchema: { properties: Record<string, unknown> } }[] } }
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
const events: DaemonEvent[] = []
const ws = new WebSocket(`ws+unix://${SOCKET}:/events`)
sockets.push(ws)
ws.on('message', (d) => events.push(JSON.parse(String(d)) as DaemonEvent))
await new Promise((ok) => ws.on('open', ok))
const s = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'build it' })).data
const other = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'other', key: 'ACME-7' })).data
const rpc = mcp(s.id)
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
const call = async (name: string, args: Record<string, unknown>) => (await rpc('tools/call', { name, arguments: args })).result!
const names = async () => (await rpc('tools/list')).result!.tools!.map((t) => t.name)

test('mcp: the six tools are listed, short, and tell the model when to use them', async () => {
  const listed = (await rpc('tools/list')).result!.tools!
  for (const n of SESSION_TOOL_NAMES) assert.ok(listed.some((t) => t.name === n), n)
  assert.match(listed.find((t) => t.name === 'set_progress')!.description, /only when the phase of the work changes, never per step/)
  assert.match(listed.find((t) => t.name === 'wake_me')!.description, /instead of polling/)
  // What every session pays for them: kept small on purpose (see the PR for the measured tokens).
  const size = JSON.stringify(SESSION_TOOLS).length
  assert.ok(size < 4200, `the six definitions are ${size} characters`)
})

test('mcp: each tool acts on the calling session and reaches the app', async () => {
  const p = await call('set_progress', { text: 'tests 3/5', fraction: 0.6 })
  assert.ok(!p.isError, p.content[0].text)
  assert.deepEqual((await get(s.id)).progress?.text, 'tests 3/5')

  const r = await call('attach_result', { title: 'Checkout page', path: 'shot.png' })
  assert.ok(!r.isError, r.content[0].text)
  assert.equal((await get(s.id)).results?.[0]?.media, 'image')
  assert.equal((await api<unknown[]>('GET', `/sessions/${s.id}/results`)).data.length, 1)

  const w = await call('wake_me', { why: 'merge when green', when: 'ci', repo: 'acme/shop', pr: 67 })
  assert.ok(!w.isError, w.content[0].text)
  assert.equal((await get(s.id)).wakes?.[0]?.watch, 'CI for acme/shop#67')
  const listed = JSON.parse((await call('wake_me', { action: 'list' })).content[0].text) as { id: string }[]
  assert.equal(listed.length, 1)
  // The user cancels it in the app (no caller): gone from the session.
  await api('DELETE', `/sessions/${s.id}/wakes/${listed[0].id}`)
  assert.deepEqual((await get(s.id)).wakes, [])

  const pr = await call('propose_session', { title: 'Flaky cart test', brief: 'Make shop/cart.test.ts pass reliably.' })
  assert.ok(!pr.isError, pr.content[0].text)
  assert.equal((await get(s.id)).proposals?.[0]?.title, 'Flaky cart test')

  for (const [name, args] of [
    ['open_view', { url: 'http://localhost:5173/' }],
    ['notify', { text: 'Needs your 2FA code', level: 'important' }]
  ] as const) {
    const x = await call(name, args)
    assert.ok(!x.isError, x.content[0].text)
  }
  await until('events', () => events.filter((e) => e.type === 'session-tool').length === 2)
  const ev = events.filter((e): e is Extract<DaemonEvent, { type: 'session-tool' }> => e.type === 'session-tool')
  assert.deepEqual(
    ev.map((e) => [e.session, e.event.tool]),
    [
      [s.id, 'open_view'],
      [s.id, 'notify']
    ]
  )
  const bad = await call('open_view', { path: 'nope.ts' })
  assert.ok(bad.isError)
  assert.match(bad.content[0].text, /no file nope.ts/)
})

test('a session uses the tools on itself only; the app dismisses', async () => {
  const r = await api<{ error: string }>('POST', `/sessions/${other.id}/tool/notify`, { text: 'hi' }, s.id)
  assert.equal(r.code, 403)
  const p = (await get(s.id)).proposals![0]
  assert.equal((await api('DELETE', `/sessions/${s.id}/proposals/${p.id}`, undefined, s.id)).code, 403, 'not its own proposal')
  await api('DELETE', `/sessions/${s.id}/proposals/${p.id}`)
  assert.deepEqual((await get(s.id)).proposals, [])
})

test('a tool turned off in the settings is not listed and refused', async () => {
  const c = await api<{ toolsOff: string[] }>('PATCH', '/config', { toolsOff: ['notify', 'wake_me'] })
  assert.deepEqual(c.data.toolsOff, ['notify', 'wake_me'])
  const now = await names()
  assert.ok(!now.includes('notify') && !now.includes('wake_me'))
  assert.ok(now.includes('set_progress'))
  const x = await call('notify', { text: 'hi' })
  assert.ok(x.isError)
  assert.match(x.content[0].text, /turned off in LARP's settings/)
  assert.equal((await api('PATCH', '/config', { toolsOff: ['nope'] })).code, 400)
  await api('PATCH', '/config', { toolsOff: [] })
  assert.ok((await names()).includes('notify'))
})
