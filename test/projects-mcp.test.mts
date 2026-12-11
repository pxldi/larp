// The project tools of LARP's MCP server, end to end: the daemon on its socket, the MCP server as a session's CLI
// starts it, a fake claude. Each change the server makes goes out as a project-change event naming the session,
// with an undo that puts the state from before back. Folders are checked, and nothing on disk changes but
// projects.json.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import WebSocket from 'ws'
import type { DaemonEvent, Session, UndoStep } from '../shared/protocol.ts'
import type { Project } from '../shared/projects.mts'

const fake = join(tmp, 'claude')
writeFileSync(fake, '#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n')
chmodSync(fake, 0o755)
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
writeFileSync(join(tmp, 'config', 'larp', 'config.json'), JSON.stringify({ claude: fake, remoteControl: false, taskList: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(tmp, 'claude-config') }] }))
const web = join(tmp, 'acme-web')
const api2 = join(tmp, 'acme-api')
const notes = join(tmp, 'notes')
for (const d of [web, api2, notes]) mkdirSync(d, { recursive: true })
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')

const children: ReturnType<typeof spawn>[] = []
const sockets: WebSocket[] = []
after(() => {
  for (const c of children) c.kill()
  for (const w of sockets) w.close()
  rmSync(tmp, { recursive: true, force: true })
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => ((res.statusCode ?? 500) >= 400 ? fail(new Error(raw)) : ok((raw ? JSON.parse(raw) : {}) as T)))
    })
    req.on('error', fail)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
async function until(what: string, ok: () => Promise<boolean> | boolean, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(30)) if (await ok()) return
  throw new Error(`timed out: ${what}`)
}

type Result = { content: { text: string }[]; isError?: boolean; tools?: { name: string }[] }
/** The LARP MCP server of one session, over stdio as Claude Code speaks to it. */
async function mcp(session: string): Promise<(name: string, args?: Record<string, unknown>) => Promise<{ ok: boolean; data: any; text: string }>> {
  const p = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '..', 'daemon', 'cli.mts'), 'mcp'], {
    env: { ...process.env, LARP_SOCKET: SOCKET, LARP_SESSION: session },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  children.push(p)
  const waiting = new Map<number, (m: { result: Result }) => void>()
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
  const rpc = (method: string, params?: unknown): Promise<{ result: Result }> =>
    new Promise((ok) => {
      const id = ++n
      waiting.set(id, ok)
      p.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const tools = (await rpc('tools/list')).result
  return async (name, args = {}) => {
    if (name === '#tools') return { ok: true, data: tools.tools!.map((t) => t.name), text: '' }
    const r = (await rpc('tools/call', { name, arguments: args })).result
    const text = r.content[0].text
    let data: unknown = null
    try {
      data = JSON.parse(text)
    } catch {
      /* an error line */
    }
    return { ok: !r.isError, data, text }
  }
}

/** The daemon's events, as the app gets them. */
const events: DaemonEvent[] = []
function follow(): Promise<void> {
  const ws = new WebSocket(`ws+unix://${SOCKET}:/events`)
  sockets.push(ws)
  ws.on('message', (d) => events.push(JSON.parse(d.toString())))
  return new Promise((ok) => ws.on('open', () => ok()))
}
const changes = () => events.filter((e): e is Extract<DaemonEvent, { type: 'project-change' }> => e.type === 'project-change')
/** Plays an undo as the app does (main/index.ts undo-project-change). */
async function undo(steps: UndoStep[]): Promise<void> {
  for (const s of steps) await api(s.method, s.path, s.body)
}

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))
await follow()
const lead = await api<Session>('POST', '/sessions', { dir: web, prompt: '', name: 'Fix the login' })
const other = await api<Session>('POST', '/sessions', { dir: api2, prompt: '', name: 'Rate limit' })
const helper = await api<Session>('POST', '/sessions', { dir: web, prompt: '', name: 'Search helper', parent: lead.id })
const call = await mcp(lead.id)
const helperCall = await mcp(helper.id)
const configFiles = () => readdirSync(join(tmp, 'config', 'larp')).sort()

test('tools: a lead gets all project tools, a helper only reads them', async () => {
  const names = (await call('#tools')).data as string[]
  for (const t of ['projects', 'project_create', 'project_update', 'project_delete', 'move_session']) assert.ok(names.includes(t), t)
  const helperNames = (await helperCall('#tools')).data as string[]
  assert.ok(helperNames.includes('projects'))
  assert.ok(!helperNames.includes('project_create') && !helperNames.includes('move_session'))
  const refused = await helperCall('project_create', { name: 'x' })
  assert.equal(refused.ok, false)
})

test('project_create: folders must exist, names must be free; the app hears who made it and can undo it', async () => {
  const before = configFiles()
  const missing = await call('project_create', { name: 'Web', folders: [join(tmp, 'nope')] })
  assert.equal(missing.ok, false)
  assert.match(missing.text, /not a folder that exists/)
  const relative = await call('project_create', { name: 'Web', folders: ['acme-web'] })
  assert.match(relative.text, /not an absolute or ~\/ path/)
  assert.deepEqual(await api('GET', '/projects'), [], 'nothing made by a refused call')

  const made = await call('project_create', { name: 'Web', folders: [web], color: 'teal' })
  assert.ok(made.ok, made.text)
  assert.equal(made.data.created.color, 'teal')
  await until('event', () => changes().length === 1)
  const e = changes()[0]
  assert.equal(e.by, lead.id)
  assert.equal(e.byName, 'Fix the login')
  assert.match(e.text, /made the project Web/)
  const dup = await call('project_create', { name: 'web' })
  assert.match(dup.text, /exists already/)

  // Undo takes it away again.
  await undo(e.undo)
  assert.deepEqual(await api('GET', '/projects'), [])
  // Only projects.json is new in the config folder.
  assert.deepEqual(configFiles().filter((f) => !before.includes(f)), ['projects.json'])
})

test('projects: counts by state, and which project this session is in and why', async () => {
  await call('project_create', { name: 'Web', folders: [web] })
  await call('project_create', { name: 'API', folders: [api2] })
  const r = await call('projects')
  assert.ok(r.ok, r.text)
  const webP = r.data.projects.find((p: { name: string }) => p.name === 'Web')
  assert.equal(webP.sessions.total, 2, 'the lead and its helper')
  assert.equal(webP.position, 1)
  assert.equal(r.data.thisSession.project, 'Web')
  assert.equal(r.data.thisSession.why, 'by its folder')
  const h = await helperCall('projects')
  assert.equal(h.data.thisSession.why, 'goes with its lead')
})

test('project_update: rename, colour, folders and position, each undone by its own undo', async () => {
  const projects = await api<Project[]>('GET', '/projects')
  const n = changes().length
  const r = await call('project_update', { project: 'web', name: 'Website', color: 'red', add_folders: [notes] })
  assert.ok(r.ok, r.text)
  assert.equal(r.data.updated.name, 'Website')
  assert.deepEqual(r.data.updated.folders.length, 2)
  await until('event', () => changes().length === n + 1)
  assert.match(changes().at(-1)!.text, /renamed the project Web to Website/)
  const bad = await call('project_update', { project: 'Website', remove_folders: [join(tmp, 'elsewhere')] })
  assert.match(bad.text, /not folders of Website/)
  const moved = await call('project_update', { project: 'API', position: 1 })
  assert.equal(moved.data.updated.position, 1)
  await until('order event', () => changes().length === n + 2)
  // Undo in reverse: the order, then the rename.
  await undo(changes()[n + 1].undo)
  await undo(changes()[n].undo)
  assert.deepEqual(await api<Project[]>('GET', '/projects'), projects)
})

test('move_session: by hand, back to automatic, the caller by default, and never a helper', async () => {
  const projects = await api<Project[]>('GET', '/projects')
  const apiP = projects.find((p) => p.name === 'API')!
  const r = await call('move_session', { project: 'API' })
  assert.ok(r.ok, r.text)
  assert.deepEqual(r.data, { session: 'this session', project: 'API', how: 'by hand' })
  assert.equal((await api<Session>('GET', `/sessions/${lead.id}`)).project, apiP.id)
  await until('event', () => /moved itself to API/.test(changes().at(-1)?.text ?? ''))
  const o = await call('move_session', { session: other.id, project: 'other' })
  assert.equal(o.data.project, 'Other')
  assert.equal((await api<Session>('GET', `/sessions/${other.id}`)).project, null)
  // Undo puts the session back as it was: automatic.
  await until('event', () => /moved Rate limit to Other/.test(changes().at(-1)?.text ?? ''))
  await undo(changes().at(-1)!.undo)
  assert.equal('project' in (await api<Session>('GET', `/sessions/${other.id}`)), false)
  const auto = await call('move_session', { project: 'auto' })
  assert.deepEqual(auto.data, { session: 'this session', project: 'Web', how: 'by its folder' })
  const h = await call('move_session', { session: helper.id, project: 'API' })
  assert.equal(h.ok, false)
  assert.match(h.text, /goes with its lead/)
  const nope = await call('move_session', { project: 'Nowhere' })
  assert.match(nope.text, /no project named Nowhere/)
})

test('project_delete: refuses an ambiguous name; the undo brings it and its hand-picked sessions back', async () => {
  // Two projects of one name, made the way the app could (the tools refuse a taken name).
  const twin = await api<Project>('POST', '/projects', { name: 'API', folders: [] })
  const amb = await call('project_delete', { project: 'api' })
  assert.equal(amb.ok, false)
  assert.match(amb.text, /more than one project is named api .*give the id/)
  await api('DELETE', `/projects/${twin.id}`)

  const before = await api<Project[]>('GET', '/projects')
  const apiP = before.find((p) => p.name === 'API')!
  await call('move_session', { session: other.id, project: 'API' })
  const r = await call('project_delete', { project: 'API' })
  assert.ok(r.ok, r.text)
  assert.equal(r.data.deleted, 'API')
  assert.match(r.data.movedByHand, /1 session was in it by hand/)
  assert.equal('project' in (await api<Session>('GET', `/sessions/${other.id}`)), false)
  await until('event', () => /deleted the project API/.test(changes().at(-1)?.text ?? ''))
  await undo(changes().at(-1)!.undo)
  assert.deepEqual(await api<Project[]>('GET', '/projects'), before)
  assert.equal((await api<Session>('GET', `/sessions/${other.id}`)).project, apiP.id)
})

test('the app changes projects without a toast: no project-change without a calling session', async () => {
  const n = changes().length
  const p = await api<Project>('POST', '/projects', { name: 'Quiet', folders: [] })
  await api('PATCH', `/projects/${p.id}`, { name: 'Still quiet' })
  await api('DELETE', `/projects/${p.id}`)
  await sleep(200)
  assert.equal(changes().length, n)
})

test('cli: larp project add/ls/rename/rm and larp mv', async () => {
  const cli = (...args: string[]): Promise<{ code: number | null; out: string; err: string }> =>
    new Promise((ok) => {
      const p = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '..', 'daemon', 'cli.mts'), ...args], { env: { ...process.env, LARP_SOCKET: SOCKET } })
      let out = ''
      let err = ''
      p.stdout.on('data', (d) => (out += d))
      p.stderr.on('data', (d) => (err += d))
      p.on('close', (code) => ok({ code, out: out.replace(/\x1b\[[0-9;]*m/g, ''), err }))
    })
  const add = await cli('project', 'add', 'Notes', notes)
  assert.equal(add.code, 0, add.err)
  assert.match(add.out, /made Notes \(p[0-9a-f]{10}\)/)
  const ls = await cli('project')
  assert.match(ls.out, /Notes .* 0 sessions/)
  assert.match(ls.out, new RegExp(`  ${notes.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  const mv = await cli('mv', other.id, 'notes')
  assert.equal(mv.out.trim(), 'Rate limit: Notes')
  const back = await cli('mv', other.id, 'auto')
  assert.equal(back.out.trim(), 'Rate limit: API (by folder)')
  assert.equal((await cli('project', 'rename', 'Notes', 'Field notes')).out.trim(), 'renamed to Field notes')
  const rm = await cli('project', 'rm', 'field notes')
  assert.equal(rm.out.trim(), 'deleted Field notes')
  const gone = await cli('project', 'rm', 'Field notes')
  assert.equal(gone.code, 1)
  assert.match(gone.err, /no project named Field notes/)
})
