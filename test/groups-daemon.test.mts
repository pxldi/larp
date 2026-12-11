// Topic groups end to end: the daemon's /projects/:id/groups and /move routes, projects.json on disk, and the
// `group` tool of LARP's MCP server as a session's CLI starts it. Each change a session makes goes out as a
// project-change event naming it, with an undo that puts the groups from before back.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

void notes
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
const lead = await api<Session>('POST', '/sessions', { dir: web, prompt: '', name: 'Bow draw weight' })
const arrows = await api<Session>('POST', '/sessions', { dir: web, prompt: '', name: 'Arrow trails' })
const docks = await api<Session>('POST', '/sessions', { dir: web, prompt: '', name: 'Harbour docks' })
const helper = await api<Session>('POST', '/sessions', { dir: web, prompt: '', name: 'Search helper', parent: lead.id })
const call = await mcp(lead.id)
const helperCall = await mcp(helper.id)
const game = await api<Project>('POST', '/projects', { name: 'ACME Game', folders: [web] })
const apiP = await api<Project>('POST', '/projects', { name: 'ACME API', folders: [api2] })
const groupsOf = async (id: string) => (await api<Project[]>('GET', '/projects')).find((p) => p.id === id)!.groups ?? []
const onDisk = () => JSON.parse(readFileSync(join(tmp, 'config', 'larp', 'projects.json'), 'utf8')) as Project[]

test('routes: make a group, move sessions in and out, fold it, rename it; projects.json keeps it', async () => {
  const g = await api<{ id: string; name: string }>('POST', `/projects/${game.id}/groups`, { name: ' Bow  weapons ', sessions: [lead.id] })
  assert.match(g.id, /^g[0-9a-f]{10}$/)
  assert.equal(g.name, 'Bow weapons')
  await assert.rejects(api('POST', `/projects/${game.id}/groups`, { name: 'bow weapons' }), /has a group named bow weapons already/)
  await assert.rejects(api('POST', `/projects/${game.id}/move`, { sessions: [helper.id], group: g.id }), /helper .* goes with its lead's group/)
  await api('POST', `/projects/${game.id}/move`, { sessions: [arrows.id], group: g.id })
  assert.deepEqual((await groupsOf(game.id))[0].sessions, [lead.id, arrows.id])
  await api('PATCH', `/projects/${game.id}/groups/${g.id}`, { collapsed: true })
  assert.equal((await groupsOf(game.id))[0].collapsed, true)
  await api('PATCH', `/projects/${game.id}/groups/${g.id}`, { collapsed: null })
  assert.equal('collapsed' in (await groupsOf(game.id))[0], false, 'null gives the fold back to the group')
  await api('PATCH', `/projects/${game.id}/groups/${g.id}`, { name: 'Bows' })
  await api('POST', `/projects/${game.id}/move`, { sessions: [arrows.id], group: null })
  assert.deepEqual(await groupsOf(game.id), [{ id: g.id, name: 'Bows', sessions: [lead.id] }])
  await until('saved', () => JSON.stringify(onDisk().find((p) => p.id === game.id)?.groups) === JSON.stringify([{ id: g.id, name: 'Bows', sessions: [lead.id] }]))
  // The app's own calls make no toast.
  assert.equal(changes().length, 0)
})

test('a move into another project\'s group puts the session there by hand; deleting a session drops it from its group', async () => {
  const b = await api<{ id: string }>('POST', `/projects/${apiP.id}/groups`, { name: 'Builds' })
  await api('POST', `/projects/${apiP.id}/move`, { sessions: [docks.id], group: b.id })
  assert.equal((await api<Session>('GET', `/sessions/${docks.id}`)).project, apiP.id)
  assert.deepEqual((await groupsOf(apiP.id))[0].sessions, [docks.id])
  const tmpS = await api<Session>('POST', '/sessions', { dir: api2, prompt: '', name: 'Throwaway' })
  await api('POST', `/projects/${apiP.id}/move`, { sessions: [tmpS.id], group: b.id })
  await api('DELETE', `/sessions/${tmpS.id}`)
  await until('forgotten', async () => !(await groupsOf(apiP.id))[0].sessions.includes(tmpS.id))
  // Back to its folders' project for the next tests.
  await api('PATCH', `/sessions/${docks.id}`, { project: 'auto' })
})

test('mcp group: create, move (default: this session), rename, delete; each with an undo that puts it back', async () => {
  const tools = await call('#tools')
  assert.ok(tools.data.includes('group'))
  assert.ok(!(await helperCall('#tools')).data.includes('group'), 'a helper goes with its lead and cannot sort')
  const before = await groupsOf(game.id)

  const made = await call('group', { action: 'create', name: 'Harbour', sessions: [docks.id] })
  assert.ok(made.ok, made.text)
  assert.equal(made.data.project, 'ACME Game', 'the project defaults to this session\'s')
  await until('event', () => /made the group Harbour in ACME Game with 1 session/.test(changes().at(-1)?.text ?? ''))
  assert.equal(changes().at(-1)!.byName, 'Bow draw weight')

  const mv = await call('group', { action: 'move', group: 'harbour' })
  assert.ok(mv.ok, mv.text)
  assert.equal(mv.data.group, 'Harbour')
  await until('event', () => /moved itself to the group Harbour/.test(changes().at(-1)?.text ?? ''))
  const afterMove = await groupsOf(game.id)
  assert.deepEqual(afterMove.find((g) => g.name === 'Harbour')!.sessions, [docks.id, lead.id])
  assert.deepEqual(afterMove.find((g) => g.name === 'Bows')!.sessions, [], 'it left Bows')
  await undo(changes().at(-1)!.undo)
  assert.deepEqual((await groupsOf(game.id)).find((g) => g.name === 'Bows')!.sessions, [lead.id])

  const ren = await call('group', { action: 'rename', group: 'Harbour', name: 'Harbour and docks' })
  assert.ok(ren.ok, ren.text)
  await until('event', () => /renamed the group Harbour in ACME Game to Harbour and docks/.test(changes().at(-1)?.text ?? ''))

  const out = await call('group', { action: 'move', group: 'none', sessions: [docks.id] })
  assert.ok(out.ok, out.text)
  assert.equal(out.data.group, null)

  const del = await call('group', { action: 'delete', group: 'Harbour and docks' })
  assert.ok(del.ok, del.text)
  await until('event', () => /deleted the group Harbour and docks/.test(changes().at(-1)?.text ?? ''))
  await undo(changes().at(-1)!.undo)
  assert.ok((await groupsOf(game.id)).some((g) => g.name === 'Harbour and docks'))

  const nope = await call('group', { action: 'move', group: 'Docs' })
  assert.equal(nope.ok, false)
  assert.match(nope.text, /no group named Docs/)
  const helperMove = await call('group', { action: 'move', group: 'Bows', sessions: [helper.id] })
  assert.equal(helperMove.ok, false)
  assert.match(helperMove.text, /goes with its lead's group/)

  await api('PUT', `/projects/${game.id}/groups`, { groups: before })
  assert.deepEqual(await groupsOf(game.id), before)
})

test('mcp group move into another project\'s group: the undo puts the session back in its own project', async () => {
  const b = (await groupsOf(apiP.id))[0]
  const r = await call('group', { action: 'move', project: 'ACME API', group: b.name })
  assert.ok(r.ok, r.text)
  assert.equal((await api<Session>('GET', `/sessions/${lead.id}`)).project, apiP.id)
  await until('event', () => /moved itself to the group Builds in ACME API/.test(changes().at(-1)?.text ?? ''))
  await undo(changes().at(-1)!.undo)
  assert.equal('project' in (await api<Session>('GET', `/sessions/${lead.id}`)), false)
  assert.deepEqual((await groupsOf(game.id)).find((g) => g.name === 'Bows')!.sessions, [lead.id])
  assert.ok(!(await groupsOf(apiP.id))[0].sessions.includes(lead.id))
})

test('projects tool: lists each project\'s groups with their sessions and the ones in none', async () => {
  const r = await call('projects')
  assert.ok(r.ok, r.text)
  const p = r.data.projects.find((x: { name: string }) => x.name === 'ACME Game')
  assert.deepEqual(
    p.groups.list.map((g: { name: string; sessions: { name: string }[] }) => [g.name, g.sessions.map((s) => s.name)]),
    [['Bows', ['Bow draw weight']]]
  )
  assert.deepEqual(p.groups.ungrouped.map((s: { name: string }) => s.name).sort(), ['Arrow trails', 'Harbour docks'])
  assert.equal(r.data.thisSession.group, 'Bows')
})

test('deleting a project: its undo brings the groups back', async () => {
  const before = await api<Project[]>('GET', '/projects')
  const r = await call('project_delete', { project: 'ACME Game' })
  assert.ok(r.ok, r.text)
  await until('event', () => /deleted the project ACME Game/.test(changes().at(-1)?.text ?? ''))
  await undo(changes().at(-1)!.undo)
  assert.deepEqual(await api<Project[]>('GET', '/projects'), before)
})
