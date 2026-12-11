// The code review tools through the LARP MCP server as a session's CLI starts it, with the daemon on its
// socket: every kind of session is offered them, they read the calling session's reviews from LARP's state
// folder, and archive_self names the open comments in its result.
import { tmp } from './isolate.mts'
import { fakeCli } from './fake-cli.mts'
import { isPipe } from '../shared/paths.mts'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import { ReviewStore } from '../shared/review-store.mts'
import { rmTmp } from './rm-tmp.mts'

const fake = fakeCli(tmp, {})
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
writeFileSync(
  join(tmp, 'config', 'larp', 'config.json'),
  JSON.stringify({ claude: fake.command, args: fake.args, remoteControl: false, taskList: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(tmp, 'claude-config') }] })
)
const ENV = { ...process.env, GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.com', GIT_CONFIG_GLOBAL: '/dev/null' }
const repo = join(tmp, 'repo')
mkdirSync(join(repo, 'src'), { recursive: true })
const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env: ENV, encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1\n')
git('add', '-A')
git('commit', '-qm', 'start')
writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1\nexport const b = a + 1\n')
git('commit', '-qam', 'b')

const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')
const { STATE } = await import('../daemon/state.mts')
assert.ok(STATE.startsWith(tmp) && (SOCKET.startsWith(tmp) || isPipe(SOCKET)), 'state and socket inside the test folder')
const store = new ReviewStore(join(STATE, 'reviews'))

const children: ReturnType<typeof spawn>[] = []
after(() => {
  for (const c of children) c.kill()
  return rmTmp(tmp)
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: SOCKET, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => ok((raw ? JSON.parse(raw) : {}) as T))
    })
    req.on('error', fail)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
async function until(what: string, ok: () => Promise<boolean>, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ok()) return
  throw new Error(`timed out: ${what}`)
}

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; inputSchema: { required?: string[] } }[] } }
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

test('mcp: every kind of session gets the review tools; they work on its own reviews in the state folder', async () => {
  const lead = await api<Session>('POST', '/sessions', { dir: repo, prompt: 'lead' })
  const helper = await api<Session>('POST', '/sessions', { dir: repo, prompt: 'help', parent: lead.id })
  for (const s of [lead, helper]) {
    const rpc = mcp(s.id)
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
    const names = (await rpc('tools/list')).result!.tools!.map((t) => t.name)
    for (const n of ['review_get', 'review_reply', 'review_show']) assert.ok(names.includes(n), `${n} for ${s.id}`)
  }
  const rpc = mcp(lead.id)
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const call = async (name: string, args: Record<string, unknown>) => (await rpc('tools/call', { name, arguments: args })).result!

  const none = await call('review_get', {})
  assert.equal(none.content[0].text, 'This session has no code reviews.', 'plain text, not JSON')

  const shown = await call('review_show', { range: 'HEAD', title: 'b', comments: [{ path: 'src/a.ts', line: 2, body: 'Name it after what it counts.', kind: 'nit' }] })
  assert.ok(!shown.isError, shown.content[0].text)
  const r = JSON.parse(shown.content[0].text)
  assert.match(r.review, /^rv-[0-9a-f]{4}$/)
  assert.equal(r.root, repo)
  const [stored] = await store.list(lead.id)
  assert.equal(stored.id, r.review, 'written where main reads')
  assert.equal((await store.list(helper.id)).length, 0)

  // The helper cannot reach the lead's review.
  const hrpc = mcp(helper.id)
  await hrpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const refused = (await hrpc('tools/call', { name: 'review_reply', arguments: { review: r.review, n: 1, text: 'x' } })).result!
  assert.ok(refused.isError)
  assert.match(refused.content[0].text, /no review/)

  const got = await call('review_get', { review: r.review })
  assert.match(got.content[0].text, /^R1 open nit, by you src\/a.ts:2$/m)

  const replied = await call('review_reply', { review: r.review, n: 'R1', text: 'Renamed.', status: 'addressed' })
  assert.equal(JSON.parse(replied.content[0].text).status, 'addressed')
  assert.equal((await store.list(lead.id))[0].comments[0].replies![0].text, 'Renamed.')

  // archive_self still archives, and names the open comments once in its result.
  writeFileSync(join(STATE, `${lead.id}.status`), 'working')
  await until('working', async () => (await api<Session>('GET', `/sessions/${lead.id}`)).status === 'working')
  // The helper runs, so the lead cannot archive itself; the helper can, with no reviews.
  const h = (await hrpc('tools/call', { name: 'archive_self', arguments: {} })).result!
  assert.ok(!h.isError, h.content[0].text)
  assert.ok(!('reviews' in JSON.parse(h.content[0].text)))
  const helper2 = await api<Session>('POST', '/sessions', { dir: repo, prompt: 'solo' })
  await store.put({ ...stored, session: helper2.id })
  const solo = mcp(helper2.id)
  await solo('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  writeFileSync(join(STATE, `${helper2.id}.status`), 'working')
  await until('working', async () => (await api<Session>('GET', `/sessions/${helper2.id}`)).status === 'working')
  const a = (await solo('tools/call', { name: 'archive_self', arguments: {} })).result!
  assert.ok(!a.isError, a.content[0].text)
  const res = JSON.parse(a.content[0].text)
  assert.match(res.reviews, new RegExp(`^This session has 1 open review comment \\(${r.review}: R1\\)\\. Say so in your reply`))
  assert.ok((await api<Session>('GET', `/sessions/${helper2.id}`)).archiveAfterTurn, 'still marked for the archive')
})
