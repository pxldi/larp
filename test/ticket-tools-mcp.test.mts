// The ticket tools end to end without Electron: a session's LARP MCP server, the daemon on its socket, and a stand-in
// app on /tickets/app that runs the real ticket code against the fake QUEST. Lists only boards open to sessions, says
// so when the app is gone, names the session in a ticket-change event, and the token never reaches the session.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import WebSocket from 'ws'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { fakeQuest } from './fixtures/fake-servers.mts'
import { QuestTracker } from '../src/main/quest/tracker.mts'
import { TrackerRegistry } from '../src/main/board/registry.mts'
import { TicketTools } from '../src/main/board/tickets.mts'
import { ticketBoards, withSessions } from '../shared/trackers-config.mts'
import type { TicketCallMsg } from '../shared/tickets.mts'

const TOKEN = 'sn_personal_example'
const quest = await fakeQuest()
const fake = join(tmp, 'claude')
writeFileSync(fake, '#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n')
chmodSync(fake, 0o755)
const cfgDir = join(tmp, 'config', 'larp')
mkdirSync(cfgDir, { recursive: true })
writeFileSync(join(cfgDir, 'config.json'), JSON.stringify({ claude: fake, remoteControl: false, taskList: false, accounts: [{ id: 'work', name: 'Work', provider: 'claude', configDir: join(tmp, 'claude-work') }] }))
const trackersFile = join(cfgDir, 'trackers.json')
const trackers = {
  trackers: [
    { id: 'garden', kind: 'quest', name: 'Garden Shed', url: quest.url, board: 3, prefixes: ['GARDEN'], tokenFile: join(cfgDir, 'garden.token') },
    { id: 'kite', kind: 'quest', name: 'Kite Club', url: quest.url, board: 5, prefixes: ['KITE'], tokenFile: join(cfgDir, 'kite.token'), sessions: false }
  ]
}
writeFileSync(trackersFile, JSON.stringify(trackers))
const repo = join(tmp, 'repo')
mkdirSync(join(repo, '.git'), { recursive: true })
writeFileSync(join(repo, 'compare.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')

const children: ReturnType<typeof spawn>[] = []
const sockets: WebSocket[] = []
const quiet = () => Object.assign(new EventEmitter(), { send() {}, close() {}, terminate() {} })
const registry = new TrackerRegistry({ cacheDir: null, events: { snapshot() {}, refreshing() {}, activity() {} } })
await registry.add(new QuestTracker({ id: 'garden', name: 'Garden Shed', url: quest.url, board: 3, prefixes: ['GARDEN'], token: TOKEN, connect: quiet }))
await registry.add(new QuestTracker({ id: 'kite', name: 'Kite Club', url: quest.url, board: 5, prefixes: ['KITE'], token: TOKEN, connect: quiet }))
after(async () => {
  for (const c of children) c.kill()
  for (const w of sockets) w.close()
  registry.stop()
  await quest.close()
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

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; description: string }[] } }
const transcript: string[] = []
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
      const line = buf.slice(0, i)
      transcript.push(line)
      const m = JSON.parse(line)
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

/** The app's part: the real ticket code, the switch read from trackers.json at each call. */
function app(): Promise<WebSocket> {
  const tools = new TicketTools({
    registry,
    open: async () => new Set(ticketBoards(JSON.parse(readFileSync(trackersFile, 'utf8'))).map((b) => b.id))
  })
  const ws = new WebSocket(`ws+unix://${SOCKET}:/tickets/app`)
  sockets.push(ws)
  ws.on('message', async (raw) => {
    const m = JSON.parse(String(raw)) as TicketCallMsg
    try {
      const a = await tools.call(m.tool, m.args)
      ws.send(JSON.stringify({ id: m.id, ok: true, result: a.result, ...(a.wrote ? { wrote: a.wrote } : {}) }))
    } catch (e) {
      ws.send(JSON.stringify({ id: m.id, ok: false, error: (e as Error).message }))
    }
  })
  return new Promise((ok) => ws.on('open', () => ok(ws)))
}

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))
const events: DaemonEvent[] = []
const evs = new WebSocket(`ws+unix://${SOCKET}:/events`)
sockets.push(evs)
evs.on('message', (d) => events.push(JSON.parse(String(d)) as DaemonEvent))
await new Promise((ok) => evs.on('open', ok))
const s = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'tidy the shed', account: 'work' })).data
const rpc = mcp(s.id)
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
const call = async (name: string, args: Record<string, unknown>) => (await rpc('tools/call', { name, arguments: args })).result!
const listed = async () => (await rpc('tools/list')).result!.tools!

test('the ticket tools are listed for the boards open to sessions, named in the descriptions', async () => {
  assert.equal(s.account, 'work')
  const tools = await listed()
  const names = tools.map((t) => t.name)
  for (const n of ['tickets', 'ticket', 'ticket_create', 'ticket_update', 'ticket_comment', 'ticket_attach', 'ticket_checklist']) assert.ok(names.includes(n), n)
  assert.match(tools.find((t) => t.name === 'ticket_checklist')!.description, /Garden Shed \(QUEST, GARDEN-…\)/)
  const desc = tools.find((t) => t.name === 'tickets')!.description
  assert.match(desc, /Garden Shed \(QUEST, GARDEN-…\)/)
  assert.doesNotMatch(desc, /Kite/)
  // No URL, no token in what the session sees.
  assert.doesNotMatch(JSON.stringify(tools), new RegExp(`${TOKEN}|127\\.0\\.0\\.1`))
})

test('without the app a call says the app must run', async () => {
  const r = await call('ticket', { key: 'GARDEN-1' })
  assert.ok(r.isError)
  assert.match(r.content[0].text, /The LARP app is not running/)
})

test('through the app: read, create, update, comment and attach; each write names the session', async () => {
  const ws = await app()
  const read = await call('ticket', { key: 'GARDEN-1' })
  assert.ok(!read.isError, read.content[0].text)
  assert.match(read.content[0].text, /"title": "Oil the hinges"/)
  const c = await call('ticket_create', { title: 'Hang the rakes', column: 'Doing' })
  assert.ok(!c.isError, c.content[0].text)
  const key = (JSON.parse(c.content[0].text) as { created: { key: string } }).created.key
  const u = await call('ticket_update', { key, description: 'Two hooks each.', column: 'Done' })
  assert.ok(!u.isError, u.content[0].text)
  const m = await call('ticket_comment', { key, text: 'Done.' })
  assert.ok(!m.isError, m.content[0].text)
  const at = await call('ticket_attach', { key, paths: ['compare.png'], comment: 'Before and after.' })
  assert.ok(!at.isError, at.content[0].text)
  const bad = await call('ticket_attach', { key, paths: ['missing.png'] })
  assert.ok(bad.isError)
  assert.match(bad.content[0].text, /missing\.png: no such file/)
  const cl = await call('ticket_checklist', { key: 'GARDEN-2', tick: ['Sort by sowing month', 104] })
  assert.ok(!cl.isError, cl.content[0].text)
  assert.equal((JSON.parse(cl.content[0].text) as { checklists: { done: number } }).checklists.done, 4)
  const listed2 = await call('ticket', { key: 'GARDEN-2' })
  assert.match(listed2.content[0].text, /"name": "Steps"/)

  await until('ticket events', () => events.filter((e) => e.type === 'ticket-change').length === 5)
  const ev = events.filter((e): e is Extract<DaemonEvent, { type: 'ticket-change' }> => e.type === 'ticket-change')
  assert.deepEqual(
    ev.map((e) => [e.by, e.board, e.what]),
    [
      [s.id, 'Garden Shed', `created ${key}`],
      [s.id, 'Garden Shed', `changed description, column of ${key}`],
      [s.id, 'Garden Shed', `commented on ${key}`],
      [s.id, 'Garden Shed', `attached compare.png to ${key} with a comment`],
      [s.id, 'Garden Shed', 'changed the checklist of GARDEN-2: ticked 2']
    ]
  )
  const up = quest.writes.find((w) => w.path.endsWith('/attachments'))!
  assert.equal((up.body as { size: number }).size, 4)
  assert.ok(quest.writes.every((w) => w.auth === `Bearer ${TOKEN}`))
  // The session never saw the token or the board's address.
  assert.doesNotMatch(transcript.join('\n'), new RegExp(TOKEN))

  // A board switched off: gone from the list for a session that asks now, out of reach for a call.
  writeFileSync(trackersFile, JSON.stringify(withSessions(trackers, 'garden', false)))
  const off = await call('ticket', { key: 'GARDEN-1' })
  assert.ok(off.isError)
  assert.match(off.content[0].text, /No board is open to sessions/)
  assert.ok(!(await listed()).some((t) => t.name.startsWith('ticket')))
  writeFileSync(trackersFile, JSON.stringify(trackers))
  ws.close()
})

test('only sessions LARP started may call, and a bad tool name is refused', async () => {
  assert.equal((await api('POST', '/tickets/call', { tool: 'ticket', args: { key: 'GARDEN-1' } })).code, 403)
  assert.equal((await api('POST', '/tickets/call', { tool: 'quest_card', args: {} }, s.id)).code, 400)
})

test('the manager reads tickets but gets no write tool, and the daemon refuses its writes', async () => {
  assert.equal((await api<{ manager: { on: boolean } }>('PATCH', '/config', { manager: { on: true } })).code, 200)
  await until('manager', async () => (await api<Session[]>('GET', '/sessions')).data.some((x) => x.manager))
  const mgr = (await api<Session[]>('GET', '/sessions')).data.find((x) => x.manager)!
  const rpcM = mcp(mgr.id)
  await rpcM('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const names = (await rpcM('tools/list')).result!.tools!.map((t) => t.name)
  assert.ok(names.includes('tickets') && names.includes('ticket'), names.join(','))
  for (const w of ['ticket_create', 'ticket_update', 'ticket_comment', 'ticket_attach', 'ticket_checklist']) assert.ok(!names.includes(w), w)
  // The manager reads checklists through ticket like any session.
  const ws = await app()
  const readM = (await rpcM('tools/call', { name: 'ticket', arguments: { key: 'GARDEN-2' } })).result!
  ws.close()
  assert.ok(!readM.isError, readM.content[0].text)
  assert.match(readM.content[0].text, /"lists"/)
  const viaMcp = (await rpcM('tools/call', { name: 'ticket_comment', arguments: { key: 'GARDEN-1', text: 'x' } })).result!
  assert.ok(viaMcp.isError)
  assert.match(viaMcp.content[0].text, /not available to the manager/)
  for (const tool of ['ticket_create', 'ticket_update', 'ticket_comment', 'ticket_attach', 'ticket_checklist'])
    assert.equal((await api('POST', '/tickets/call', { tool, args: { key: 'GARDEN-1' } }, mgr.id)).code, 403, tool)
})
