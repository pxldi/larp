// show_in_panel end to end: the daemon on its socket and the LARP MCP server as a session's CLI starts it. The
// tool checks the target for the calling session and answers what the card opens; nothing else changes.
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
mkdirSync(join(repo, '.git'), { recursive: true })
mkdirSync(join(repo, 'src'), { recursive: true })
writeFileSync(join(repo, 'src', 'a.ts'), 'one\ntwo\nthree\n')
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

type Reply = { result?: { content: { text: string }[]; isError?: boolean; tools?: { name: string; description: string; inputSchema: { properties: Record<string, unknown> } }[] } }
/** The LARP MCP server of one session, spoken to over stdio as Claude Code does. */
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
const s = await api<Session>('POST', '/sessions', { dir: repo, prompt: 'look' })
// A command the session left running in the background, as Claude Code writes it.
const file = transcriptPath(s.dir, s.id, s.configDir)
mkdirSync(dirname(file), { recursive: true })
const rec = (type: string, content: unknown[]) => JSON.stringify({ type, uuid: `${type}-${Math.random()}`, timestamp: new Date().toISOString(), message: { role: type, content } })
appendFileSync(
  file,
  `${rec('assistant', [{ type: 'tool_use', id: 'toolu_bg', name: 'Bash', input: { command: 'npm run dev', description: 'Start the dev server', run_in_background: true } }])}\n` +
    `${rec('user', [{ type: 'tool_result', tool_use_id: 'toolu_bg', content: 'Command running in background with ID: b7dev. Output is being written to: /t/b7dev.output', is_error: false }])}\n`
)
const rpc = mcp(s.id)
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
const call = async (args: Record<string, unknown>) => (await rpc('tools/call', { name: 'show_in_panel', arguments: args })).result!

test('mcp: show_in_panel is offered, says when to use it, and answers what the card opens', async () => {
  const tool = (await rpc('tools/list')).result!.tools!.find((t) => t.name === 'show_in_panel')
  assert.ok(tool)
  assert.match(tool.description, /Not for every file you read/)
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['end_line', 'kind', 'line', 'note', 'path', 'range', 'repo', 'task', 'title', 'url'])

  const f = await call({ kind: 'file', path: 'src/a.ts', line: 1, end_line: 2, note: 'Here' })
  assert.ok(!f.isError, f.content[0].text)
  assert.equal(JSON.parse(f.content[0].text).path, join(repo, 'src', 'a.ts'))
  const c = JSON.parse((await call({ kind: 'changes', range: 'HEAD~1..' })).content[0].text)
  assert.deepEqual([c.card, c.repo, c.own], ['changes', repo, true])
  assert.equal(JSON.parse((await call({ kind: 'url', url: 'https://example.com' })).content[0].text).url, 'https://example.com/')
  const t = JSON.parse((await call({ kind: 'task', task: 'b7dev' })).content[0].text)
  assert.deepEqual([t.task, t.name], ['b7dev', 'Start the dev server'])
})

test('mcp: show_in_panel refuses what it cannot open', async () => {
  for (const [args, why] of [
    [{ kind: 'file', path: 'src/missing.ts' }, /no file/],
    [{ kind: 'file', path: 'src/a.ts', line: 9 }, /past its end/],
    [{ kind: 'url', url: 'file:///etc/hosts' }, /only http and https/],
    [{ kind: 'task', task: 'nope' }, /no background task/],
    [{ kind: 'changes', repo: tmp }, /not in a git or Mercurial repository/]
  ] as const) {
    const r = await call(args)
    assert.ok(r.isError, JSON.stringify(args))
    assert.match(r.content[0].text, why)
  }
})
