// The `usage` tool end to end: the daemon on its socket with the app's meters (PUT /usage), the LARP MCP server as
// a session's CLI starts it, and a fake claude. A plain session, a helper and the manager all read it; it names
// accounts and never shows ids or config folders.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import type { AccountUsage } from '../shared/accounts.mts'

const fake = join(tmp, 'claude')
writeFileSync(fake, '#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n')
chmodSync(fake, 0o755)
// agy is "installed" (the file is there) but never run: the report only checks that it exists.
const agy = join(tmp, 'agy')
writeFileSync(agy, '#!/bin/sh\nexit 1\n')
chmodSync(agy, 0o755)
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
const accounts = [
  { id: 'personal', name: 'Personal', provider: 'claude', configDir: join(tmp, 'claude-personal') },
  { id: 'work', name: 'Work', provider: 'claude', configDir: join(tmp, 'claude-work') }
]
writeFileSync(join(tmp, 'config', 'larp', 'config.json'), JSON.stringify({ claude: fake, agy, remoteControl: false, taskList: false, accounts }))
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
async function client(session: string) {
  const rpc = mcp(session)
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  return {
    names: async () => (await rpc('tools/list')).result!.tools!.map((t) => t.name),
    usage: async (args: Record<string, unknown> = {}) => (await rpc('tools/call', { name: 'usage', arguments: args })).result!,
    call: async (name: string, args: Record<string, unknown>) => (await rpc('tools/call', { name, arguments: args })).result!
  }
}

const inMin = (m: number): string => new Date(Date.now() + m * 60_000).toISOString()
const meter = (id: string, name: string, pct: number, ageMin = 1): AccountUsage => ({
  account: { id, name, provider: 'claude' },
  windows: [
    { label: '5h', pct: pct / 2, resetsAt: inMin(120), forecast: { k: 'safe' } },
    { label: 'Week', pct, resetsAt: inMin(3 * 24 * 60), forecast: { k: 'safe' } }
  ],
  problem: null,
  hint: `Run: CLAUDE_CONFIG_DIR=${join(tmp, `claude-${id}`)} claude`,
  updatedAt: inMin(-ageMin)
})
const agyMeter: AccountUsage = {
  account: { id: 'agy', name: 'Antigravity', provider: 'agy' },
  windows: [{ label: '5h · Gemini', pct: 31, resetsAt: inMin(300), forecast: { k: 'sparse' } }],
  problem: null,
  updatedAt: inMin(-1)
}
/** The text's last line is the report as JSON. */
const jsonOf = (text: string) => JSON.parse(text.split('\n').at(-1)!) as { best: { account: string | null }; accounts: { name: string; problem?: string; limits: unknown[] }[] }
const noLeaks = (text: string): void => {
  for (const leak of [tmp, 'configDir', 'CLAUDE_CONFIG_DIR', '"personal"', '"work"']) assert.ok(!text.includes(leak), `leaks ${leak}`)
}

let leadId = ''
await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))

test('a plain session: missing numbers first, then every account with the best one; one account by name', async () => {
  const lead = (await api<Session>('POST', '/sessions', { dir: repo, account: 'personal', prompt: 'lead' })).data
  leadId = lead.id
  const c = await client(lead.id)
  assert.ok((await c.names()).includes('usage'))

  // Before the app sent anything: every account is there, without numbers; agy is installed, so it is listed.
  const none = await c.usage()
  assert.ok(!none.isError, none.content[0].text)
  const t0 = none.content[0].text
  assert.match(t0, /^Personal: no numbers from the LARP app yet; ~\$0\.00 today$/m)
  assert.match(t0, /^Work: no numbers from the LARP app yet; ~\$0\.00 today$/m)
  assert.match(t0, /^Antigravity: no numbers from the LARP app yet$/m)
  assert.match(t0, /^Best for new work: no account with fresh numbers/m)
  noLeaks(t0)

  assert.equal((await api('PUT', '/usage', { list: [meter('personal', 'Personal', 80), meter('work', 'Work', 20), agyMeter] })).code, 200)
  const r = await c.usage()
  const text = r.content[0].text
  assert.match(text, /^Personal: 5h 40%, resets (\w{3} )?\d\d:\d\d; Week 80%, resets \w{3} \d\d:\d\d; ~\$0\.00 today$/m)
  assert.match(text, /^Work \(best for new work\): 5h 10%, resets (\w{3} )?\d\d:\d\d; Week 20%, resets \w{3} \d\d:\d\d; ~\$0\.00 today$/m)
  assert.match(text, /^Antigravity: 5h · Gemini 31%, resets (\w{3} )?\d\d:\d\d$/m)
  assert.match(text, /^Best for new work: Work, most headroom \(Week 20% used; Personal Week 80%\)$/m)
  const rep = jsonOf(text)
  assert.equal(rep.best.account, 'Work')
  assert.deepEqual(rep.accounts.map((a) => a.name), ['Personal', 'Work', 'Antigravity'])
  noLeaks(text)

  const one = await c.usage({ account: 'WORK' })
  assert.deepEqual(jsonOf(one.content[0].text).accounts.map((a) => a.name), ['Work'])
  const bad = await c.usage({ account: 'personal-2' })
  assert.ok(bad.isError)
  assert.equal(bad.content[0].text, 'no account named personal-2; LARP knows Personal, Work, Antigravity')

  // Numbers 40 minutes old: marked stale, and no account is picked.
  await api('PUT', '/usage', { list: [meter('personal', 'Personal', 80, 40), meter('work', 'Work', 20, 40)] })
  const stale = (await c.usage()).content[0].text
  assert.match(stale, /^Personal \(stale reading, 40 min ago\): /m)
  assert.match(stale, /^Antigravity: no numbers from the LARP app yet$/m)
  assert.equal(jsonOf(stale).best.account, null)
})

test('a helper and the manager read it too', async () => {
  await api('PUT', '/usage', { list: [meter('personal', 'Personal', 80), meter('work', 'Work', 20), agyMeter] })
  const l = await client(leadId)
  const started = await l.call('start_helper', { dir: repo, prompt: 'look at the limits', name: 'Helper' })
  assert.ok(!started.isError, started.content[0].text)
  const helper = JSON.parse(started.content[0].text) as { id: string }
  const h = await client(helper.id)
  assert.ok((await h.names()).includes('usage'))
  const hr = await h.usage()
  assert.ok(!hr.isError, hr.content[0].text)
  assert.equal(jsonOf(hr.content[0].text).best.account, 'Work')

  await api('PATCH', '/config', { manager: { on: true } })
  await until('manager', async () => (await api<Session[]>('GET', '/sessions')).data.some((s) => s.manager && s.running))
  const mgr = (await api<Session[]>('GET', '/sessions')).data.find((s) => s.manager)!
  const m = await client(mgr.id)
  assert.ok((await m.names()).includes('usage'))
  const mr = await m.usage()
  assert.ok(!mr.isError, mr.content[0].text)
  assert.deepEqual(jsonOf(mr.content[0].text).accounts.map((a) => a.name), ['Personal', 'Work', 'Antigravity'])
  noLeaks(mr.content[0].text)
})
