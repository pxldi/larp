// start_helper without an account, end to end: the daemon on its socket with the app's meters (PUT /usage), the
// LARP MCP server as the lead's CLI starts it, and a fake claude. The helper goes to the account with the most
// headroom, and the lead reads which one and why.
import { tmp } from './isolate.mts'
import { fakeCli } from './fake-cli.mts'
import { isPipe } from '../shared/paths.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AccountChoice, Session } from '../shared/protocol.ts'
import type { AccountUsage } from '../shared/accounts.mts'
import { rmTmp } from './rm-tmp.mts'

const fake = fakeCli(tmp, {})
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
const accounts = [
  { id: 'personal', name: 'Personal', provider: 'claude', configDir: join(tmp, 'claude-personal') },
  { id: 'team', name: 'Team', provider: 'claude', configDir: join(tmp, 'claude-team') }
]
writeFileSync(join(tmp, 'config', 'larp', 'config.json'), JSON.stringify({ claude: fake.command, args: fake.args, remoteControl: false, taskList: false, accounts }))
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')
const { STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp) && (SOCKET.startsWith(tmp) || isPipe(SOCKET)), 'state and socket inside the test folder')

const children: ReturnType<typeof spawn>[] = []
after(() => {
  for (const c of children) c.kill()
  return rmTmp(tmp)
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function api<T>(method: string, path: string, body?: unknown): Promise<{ code: number; data: T }> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => ok({ code: res.statusCode ?? 0, data: (raw ? JSON.parse(raw) : {}) as T }))
    })
    req.on('error', fail)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
async function until(what: string, ok: () => Promise<boolean>, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ok()) return
  throw new Error(`timed out: ${what}`)
}

function mcp(session: string): (method: string, params?: unknown) => Promise<{ result?: { content: { text: string }[]; isError?: boolean } }> {
  const p = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '..', 'daemon', 'cli.mts'), 'mcp'], {
    env: { ...process.env, LARP_SOCKET: SOCKET, LARP_SESSION: session },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  children.push(p)
  const waiting = new Map<number, (m: never) => void>()
  let buf = ''
  p.stdout!.on('data', (d) => {
    buf += d
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
      const m = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      waiting.get(m.id)?.(m as never)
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

const meter = (id: string, name: string, pct: number, ageMin = 1): AccountUsage => ({
  account: { id, name, provider: 'claude' },
  windows: [{ label: '5h', pct, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }],
  problem: null,
  updatedAt: new Date(Date.now() - ageMin * 60_000).toISOString()
})

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))

test('start_helper: no account named goes to the most headroom and says why; a named one is kept', async () => {
  const lead = (await api<Session>('POST', '/sessions', { dir: repo, account: 'personal', prompt: 'lead' })).data
  assert.equal(lead.account, 'personal')
  const rpc = mcp(lead.id)
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })

  // Without numbers: the lead's account, and the lead hears there was nothing to compare.
  const plain = (await rpc('tools/call', { name: 'start_helper', arguments: { dir: repo, prompt: 'a', name: 'First' } })).result!
  assert.ok(!plain.isError, plain.content[0].text)
  const p = JSON.parse(plain.content[0].text) as { id: string; account?: string }
  assert.equal((await api<Session>('GET', `/sessions/${p.id}`)).data.account, 'personal')
  assert.match(p.account ?? '', /^Personal: yours; no fresh plan usage numbers/)

  assert.equal((await api('PUT', '/usage', { list: [meter('personal', 'Personal', 80), meter('team', 'Team', 20)] })).code, 200)
  const choice = (await api<AccountChoice>('GET', `/accounts?parent=${lead.id}`)).data
  assert.equal(choice.suggested, 'personal')
  assert.deepEqual(choice.best, { id: 'team', why: 'most headroom (5h 20% used; Personal 5h 80%)' })

  const r = (await rpc('tools/call', { name: 'start_helper', arguments: { dir: repo, prompt: 'b', name: 'Second' } })).result!
  assert.ok(!r.isError, r.content[0].text)
  const h = JSON.parse(r.content[0].text) as { id: string; account?: string }
  assert.equal(h.account, 'Team: most headroom (5h 20% used; Personal 5h 80%)')
  assert.equal((await api<Session>('GET', `/sessions/${h.id}`)).data.account, 'team')

  const named = (await rpc('tools/call', { name: 'start_helper', arguments: { dir: repo, prompt: 'c', name: 'Third', account: 'personal' } })).result!
  const n = JSON.parse(named.content[0].text) as { id: string; account?: string }
  assert.equal(n.account, undefined, 'a named account needs no line')
  assert.equal((await api<Session>('GET', `/sessions/${n.id}`)).data.account, 'personal')

  // Numbers 40 minutes old do not count: back to the lead's account.
  await api('PUT', '/usage', { list: [meter('personal', 'Personal', 80, 40), meter('team', 'Team', 20, 40)] })
  assert.equal((await api<AccountChoice>('GET', `/accounts?parent=${lead.id}`)).data.best, null)
})
