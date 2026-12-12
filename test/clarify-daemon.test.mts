// Clarify before start, end to end: the daemon on its socket, the LARP MCP server as a lead's CLI starts it, and a
// fake claude whose `-p` classifier answers by the brief. One call per start: a check's pick is taken by the start
// that follows; a held helper comes back to its lead and starts on its answers without asking again; a board start
// the manager would make is held once, logged, and becomes a card with the questions.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { CheckResult, HeldStart, Session } from '../shared/protocol.ts'
import type { ManagerAction } from '../shared/manager.mts'
import { isPipe } from '../shared/paths.mts'
import { rmTmp } from './rm-tmp.mts'

// The classifier is a `claude -p` call, which runs the configured claude without its args: a node fake cannot answer it.
const LINUX_ONLY = { skip: process.platform === 'win32' && 'needs a sh fake CLI' }

const calls = join(tmp, 'classify.log')
const fake = join(tmp, 'claude')
const oneShot = join(tmp, 'one-shot.mjs')
// The classifier stand-in: a light pick, a question when the brief says "unclear", a note when the call lists one.
writeFileSync(
  oneShot,
  `import { appendFileSync } from 'node:fs'
let input = ''
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  const classify = process.argv.join(' ').includes('sort tasks')
  let result = 'A title'
  if (classify) {
    appendFileSync(${JSON.stringify(calls)}, input.split('\\n').find((l) => l && !l.startsWith('Task:') && !l.startsWith('<')) + '\\n')
    const questions = /unclear/.test(input) ? [{ q: 'Which enemy type?', options: ['Melee', 'Ranged'] }] : []
    const notes = /Research notes/.test(input) ? ['docs/research/combat.md'] : undefined
    result = JSON.stringify({ tier: 'light', label: 'new-feature', reason: 'small', questions, ...(notes ? { notes } : {}) })
  }
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result, total_cost_usd: 0.0003, modelUsage: { 'claude-haiku-5-5': {} } }))
})
`
)
writeFileSync(
  fake,
  `#!/bin/sh\nfor a in "$@"; do [ "$a" = "-p" ] && exec "${process.execPath}" "${oneShot}" "$@"; done\nprintf '%s\\n' "$@" > "${tmp}/argv-$LARP_SESSION"\nstty raw -echo 2>/dev/null\nexec cat > /dev/null\n`
)
chmodSync(fake, 0o755)
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
const accounts = [{ id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-only') }]
writeFileSync(
  join(tmp, 'config', 'larp', 'config.json'),
  JSON.stringify({ claude: fake, remoteControl: false, taskList: false, autoTitles: false, accounts, manager: { on: true, rules: { ticketStart: true }, ticketColumn: 'Ready' } })
)
const repo = join(tmp, 'acme-game')
mkdirSync(join(repo, 'docs', 'research'), { recursive: true })
writeFileSync(join(repo, 'docs', 'research', 'combat.md'), '# combat\n')
const plain = join(tmp, 'acme-docs')
mkdirSync(plain, { recursive: true })
writeFileSync(join(plain, 'README.md'), '# docs\n')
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
const classified = (): number => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean).length : 0)
const argv = (id: string): string[] => (existsSync(join(tmp, `argv-${id}`)) ? readFileSync(join(tmp, `argv-${id}`), 'utf8').split('\n') : [])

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
async function until(what: string, ok: () => Promise<boolean> | boolean, ms = 8000): Promise<void> {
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

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))

test('New session: the check finds the questions, and the start after it takes its pick without a second call', LINUX_ONLY, async () => {
  const before = classified()
  const c = (await api<CheckResult>('POST', '/sessions/check', { dir: plain, prompt: 'Add an enemy, unclear which', model: 'auto', account: 'only' })).data
  assert.deepEqual(c.questions, [{ q: 'Which enemy type?', options: ['Melee', 'Ranged'] }])
  assert.match(c.id, /^c[0-9a-f]{12}$/)
  assert.equal(classified(), before + 1)
  const s = (await api<Session>('POST', '/sessions', { dir: plain, prompt: 'Add an enemy, unclear which\n\nClarified:\n- Which enemy type? Ranged', model: 'auto', account: 'only', checked: c.id })).data
  assert.equal(classified(), before + 1, 'one call for the check and the start')
  assert.equal(s.pick?.tier, 'light')
  assert.equal(s.pick?.by, 'classifier')
  await until('launched', () => argv(s.id).length > 1)
  assert.equal(argv(s.id)[argv(s.id).indexOf('--model') + 1], 'sonnet')
  // A model picked by hand: the check still asks, the session keeps no pick.
  const c2 = (await api<CheckResult>('POST', '/sessions/check', { dir: plain, prompt: 'Fix the README title', model: 'opus', account: 'only' })).data
  assert.deepEqual(c2.questions, [])
  const own = (await api<Session>('POST', '/sessions', { dir: plain, prompt: 'Fix the README title', model: 'opus', account: 'only', checked: c2.id })).data
  assert.equal(own.pick, undefined)
  assert.equal(classified(), before + 2)
})

test('a folder with research notes: the call names one and the brief gets a "Relevant notes:" line', LINUX_ONLY, async () => {
  const s = (await api<Session>('POST', '/sessions', { dir: repo, prompt: 'Tune the combat numbers', model: 'auto', account: 'only' })).data
  assert.equal(s.prompt, 'Tune the combat numbers\n\nRelevant notes: docs/research/combat.md')
  assert.deepEqual(s.pick?.notes, ['docs/research/combat.md'])
})

test('a helper with ask_first: the questions go back to the lead, the answers start it, nothing is asked twice', LINUX_ONLY, async () => {
  const lead = (await api<Session>('POST', '/sessions', { dir: plain, account: 'only', prompt: 'lead', model: 'opus' })).data
  const call = mcp(lead.id)
  await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } })
  const list = await call('tools/list')
  const tool = (list.result as unknown as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] }).tools.find((t) => t.name === 'start_helper')!
  assert.ok('ask_first' in tool.inputSchema.properties && 'answers' in tool.inputSchema.properties)
  const before = classified()
  const args = { dir: plain, prompt: 'Add an enemy, unclear which', name: 'enemies' }
  const held = await call('tools/call', { name: 'start_helper', arguments: { ...args, ask_first: true } })
  const r = JSON.parse(held.result!.content[0].text) as { started: boolean; why: string; questions: unknown[] }
  assert.equal(r.started, false)
  assert.match(r.why, /answers/)
  assert.deepEqual(r.questions, [{ q: 'Which enemy type?', options: ['Melee', 'Ranged'] }])
  const helpers = async (): Promise<Session[]> => (await api<Session[]>('GET', '/sessions')).data.filter((s) => s.parent === lead.id)
  assert.equal((await helpers()).length, 0, 'nothing started')
  // The answers: the brief gets them, the helper starts on the check's pick, and it is not asked again.
  const go = await call('tools/call', { name: 'start_helper', arguments: { ...args, answers: 'Which enemy type? Ranged', ask_first: true } })
  const started = JSON.parse(go.result!.content[0].text) as { id: string; model?: string }
  assert.ok(started.id)
  const h = (await helpers())[0]
  assert.equal(h.prompt, 'Add an enemy, unclear which\n\nClarified:\nWhich enemy type? Ranged')
  assert.equal(h.pick?.by, 'classifier')
  assert.equal(classified(), before + 1, 'the held check and the start: one call')
  // Default (Settings off for helpers): no asking; the Auto pick is the only call.
  const plainStart = await call('tools/call', { name: 'start_helper', arguments: { dir: plain, prompt: 'Add another unclear enemy', name: 'more' } })
  assert.ok(JSON.parse(plainStart.result!.content[0].text).id)
  assert.equal(classified(), before + 2)
  // Settings on for helpers: held without ask_first.
  await api('PATCH', '/config', { modelChoice: { ask: { helpers: true } } })
  const byCfg = await call('tools/call', { name: 'start_helper', arguments: { dir: plain, prompt: 'Yet another unclear enemy', name: 'third' } })
  assert.equal(JSON.parse(byCfg.result!.content[0].text).started, false)
  await api('PATCH', '/config', { modelChoice: { ask: { helpers: false } } })
})

test('a board start the manager would make: held once, one line in its log, a card with the questions', LINUX_ONLY, async () => {
  await until('manager up', async () => (await api<Session[]>('GET', '/sessions')).data.some((s) => s.manager))
  const start = { dir: plain, key: 'ACME-7', prompt: '/ticket ACME-7', title: 'Inventory, unclear layout', worktree: false, rule: { id: 'ticketStart', why: 'ACME-7 was moved to Ready' } }
  const r = await api<HeldStart>('POST', '/sessions', start)
  assert.equal(r.code, 202)
  assert.equal(r.data.held, 'clarify')
  assert.equal(r.data.questions.length, 1)
  const all = (await api<Session[]>('GET', '/sessions')).data
  assert.ok(!all.some((s) => s.key === 'ACME-7'), 'not started')
  const log = (await api<ManagerAction[]>('GET', '/manager/actions')).data
  const line = log.find((a) => a.rule === 'clarify')!
  assert.equal(line.mark, 'clarify:ACME-7')
  assert.match(line.why, /ACME-7 was moved to Ready; the ticket leaves one question open, so it was not started/)
  const m = all.find((s) => s.manager)!
  const card = m.proposals?.find((p) => p.key === 'ACME-7')
  assert.ok(card)
  assert.equal(card.title, 'ACME-7 needs clarification')
  assert.equal(card.brief, '/ticket ACME-7')
  assert.deepEqual(card.questions, [{ q: 'Which enemy type?', options: ['Melee', 'Ranged'] }])
  // A clear ticket starts, on the check's pick.
  const before = classified()
  const ok = await api<Session>('POST', '/sessions', { ...start, key: 'ACME-8', prompt: '/ticket ACME-8', title: 'Fix the typo in the inventory label', rule: { id: 'ticketStart', why: 'ACME-8 was moved to Ready' } })
  assert.equal(ok.code, 201)
  assert.equal(ok.data.key, 'ACME-8')
  assert.equal(classified(), before + 1)
})

test("Auto's own board start reads the ticket first too: held with the questions, a clear one starts", LINUX_ONLY, async () => {
  await api('PATCH', '/config', { manager: { level: 'auto', auto: { start: true, column: 'Ready' } } })
  const start = { dir: plain, key: 'ACME-9', prompt: '/ticket ACME-9', title: 'Shop, unclear scope', worktree: false, rule: { id: 'autoStart', why: 'ACME-9 is in Ready' } }
  const r = await api<HeldStart>('POST', '/sessions', start)
  assert.equal(r.code, 202)
  assert.equal(r.data.questions.length, 1)
  const log = (await api<ManagerAction[]>('GET', '/manager/actions')).data
  assert.ok(log.some((a) => a.rule === 'clarify' && a.mark === 'clarify:ACME-9'))
  assert.ok(!log.some((a) => a.rule === 'autoStart' && a.what.includes('ACME-9')), 'no Auto start logged')
  const before = classified()
  const ok = await api<Session>('POST', '/sessions', { ...start, key: 'ACME-10', prompt: '/ticket ACME-10', title: 'Fix the shop label typo', rule: { id: 'autoStart', why: 'ACME-10 is in Ready' } })
  assert.equal(ok.code, 201)
  assert.equal(ok.data.key, 'ACME-10')
  assert.equal(classified(), before + 1)
  await api('PATCH', '/config', { manager: { level: 'suggest' } })
})
