// archive_self end to end: the daemon on its socket, the LARP MCP server as a session's CLI starts it, and a
// fake claude. The tool marks only the calling session; the daemon refuses any other caller.
import { tmp } from './isolate.mts'
import { fakeCli } from './fake-cli.mts'
import { isPipe } from '../shared/paths.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import { rmTmp } from './rm-tmp.mts'

const fake = fakeCli(tmp, {})
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
writeFileSync(join(tmp, 'config', 'larp', 'config.json'), JSON.stringify({ claude: fake.command, args: fake.args, remoteControl: false, taskList: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(tmp, 'claude-config') }] }))
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')
const { STATE } = await import('../daemon/sessions.mts')
const { transcriptPath } = await import('../daemon/transcript.mts')
assert.ok(STATE.startsWith(tmp) && (SOCKET.startsWith(tmp) || isPipe(SOCKET)), 'state and socket inside the test folder')

const children: ReturnType<typeof spawn>[] = []
after(() => {
  for (const c of children) c.kill()
  return rmTmp(tmp)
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
/** The reply after the call, as the CLI writes it to the transcript: the daemon archives once it is there. */
async function reply(id: string, text: string): Promise<void> {
  const s = await get(id)
  const file = transcriptPath(s.dir, s.id, s.configDir)
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`)
}
async function until(what: string, ok: () => Promise<boolean>, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ok()) return
  throw new Error(`timed out: ${what}`)
}

/** The LARP MCP server of one session, spoken to over stdio as Claude Code does. */
function mcp(session: string): (method: string, params?: unknown) => Promise<{ result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; description: string }[] } }> {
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

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))

test('mcp: archive_self marks the calling session, which is archived once its turn ends', async () => {
  const s = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'tidy up' })).data
  const rpc = mcp(s.id)
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const tools = (await rpc('tools/list')).result!.tools!
  const tool = tools.find((t) => t.name === 'archive_self')
  assert.ok(tool, 'offered to a plain session')
  assert.match(tool.description, /only when the user asked for it or agreed to it/)
  writeFileSync(join(STATE, `${s.id}.status`), 'working')
  await until('working', async () => (await get(s.id)).status === 'working')
  const r = (await rpc('tools/call', { name: 'archive_self', arguments: { session: 'someone-else' } })).result!
  assert.ok(!r.isError, r.content[0].text)
  assert.match(r.content[0].text, /call no more tools/)
  assert.ok((await get(s.id)).archiveAfterTurn, 'marked, not archived mid-turn')
  assert.ok(!(await get(s.id)).archived)
  await reply(s.id, 'Archiving this session once this reply ends.')
  writeFileSync(join(STATE, `${s.id}.status`), 'waiting')
  await until('archived', async () => !!(await get(s.id)).archived)
  const done = await get(s.id)
  assert.ok(done.archivedBySelf)
  await until('stopped', async () => !(await get(s.id)).running)

  // Called again on an archived session: refused, nothing changes.
  const again = (await rpc('tools/call', { name: 'archive_self', arguments: {} })).result!
  assert.ok(again.isError)
})

test('mcp: a helper gets archive_self; its lead and the app cannot archive it through that route', async () => {
  const lead = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'lead' })).data
  const h = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'help', parent: lead.id })).data
  const helperRpc = mcp(h.id)
  await helperRpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  assert.ok((await helperRpc('tools/list')).result!.tools!.some((t) => t.name === 'archive_self'))

  const byLead = await api<{ error: string }>('POST', `/sessions/${h.id}/archive-self`, undefined, lead.id)
  assert.equal(byLead.code, 403)
  assert.match(byLead.data.error, /only archive itself/)
  assert.equal((await api('POST', `/sessions/${h.id}/archive-self`)).code, 403, 'the app archives through PATCH, not here')
  assert.ok(!(await get(h.id)).archiveAfterTurn)

  // The lead's own call archives the lead's own session only, and is refused while its helper runs.
  const leadRpc = mcp(lead.id)
  await leadRpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const refused = (await leadRpc('tools/call', { name: 'archive_self', arguments: {} })).result!
  assert.ok(refused.isError)
  assert.match(refused.content[0].text, /still runs under this session/)

  const ok = (await helperRpc('tools/call', { name: 'archive_self', arguments: {} })).result!
  assert.ok(!ok.isError, ok.content[0].text)
  writeFileSync(join(STATE, `${h.id}.status`), 'working')
  await sleep(200)
  await reply(h.id, 'Done; archiving myself.')
  writeFileSync(join(STATE, `${h.id}.status`), 'waiting')
  await until('helper archived', async () => !!(await get(h.id)).archived)
  assert.ok(!(await get(lead.id)).archived, 'the lead stays')
  // The lead's roster says so.
  const roster = (await api<Session[]>('GET', '/sessions')).data.find((x) => x.id === h.id)!
  assert.ok(roster.archived && roster.archivedBySelf)
})

test('mcp: rename_session renames the caller or one of its helpers, and nothing else', async () => {
  const lead = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'lead the work' })).data
  const h = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'help out', parent: lead.id })).data
  const other = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'something else' })).data
  const leadRpc = mcp(lead.id)
  const helperRpc = mcp(h.id)
  for (const rpc of [leadRpc, helperRpc]) {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
    assert.ok((await rpc('tools/list')).result!.tools!.some((t) => t.name === 'rename_session'))
  }
  const own = (await leadRpc('tools/call', { name: 'rename_session', arguments: { name: 'Release lead' } })).result!
  assert.ok(!own.isError, own.content[0].text)
  assert.equal((await get(lead.id)).name, 'Release lead')
  assert.equal((await get(lead.id)).nameFrom, 'user')
  const helper = (await leadRpc('tools/call', { name: 'rename_session', arguments: { name: 'Changelog', session: h.id } })).result!
  assert.ok(!helper.isError, helper.content[0].text)
  assert.equal((await get(h.id)).name, 'Changelog')
  const self = (await helperRpc('tools/call', { name: 'rename_session', arguments: { name: 'Changelog draft' } })).result!
  assert.ok(!self.isError, self.content[0].text)
  assert.equal((await get(h.id)).name, 'Changelog draft')
  for (const [rpc, target] of [[leadRpc, other.id], [helperRpc, lead.id]] as const) {
    const r = (await rpc('tools/call', { name: 'rename_session', arguments: { name: 'Taken over', session: target } })).result!
    assert.ok(r.isError, 'refused')
    assert.match(r.content[0].text, /neither this session nor one of its helpers/)
  }
  assert.equal((await get(other.id)).name, 'something else')
  assert.equal((await api('POST', `/sessions/${other.id}/rename`, { name: 'x' })).code, 403, 'the app renames through PATCH')
})
