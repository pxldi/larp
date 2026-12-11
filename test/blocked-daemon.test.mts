// The chat's "Review" on an auto mode block, through the daemon: only the app may open /permissions in a session,
// the daemon types the command and moves to the "Recently blocked" tab, and an empty tab (the CLI was restarted
// since the block) is closed again. The fake CLI draws the screens recorded from Claude Code 2.1.345.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import { rmTmp } from './rm-tmp.mts'

const fixtures = join(import.meta.dirname, 'fixtures')
const keys = join(tmp, 'keys.log')
const listed = join(tmp, 'listed')
const fake = join(tmp, 'claude')
// Draws the idle screen; Enter after /permissions draws the dialog on "Allow", ← its "Recently blocked" tab (empty,
// or with a row when `listed` exists), Esc closes it. Every chunk it reads goes to keys.log.
writeFileSync(
  join(tmp, 'fake.mjs'),
  `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
const screen = (f) => JSON.parse(readFileSync(${JSON.stringify(fixtures)} + '/' + f, 'utf8'))
const draw = (lines) => process.stdout.write('\\x1b[2J\\x1b[H' + lines.join('\\r\\n'))
if (process.stdin.isTTY) process.stdin.setRawMode(true)
draw(screen('cc345-blocked-resumed.json'))
let typed = ''
process.stdin.on('data', (d) => {
  const k = d.toString()
  appendFileSync(${JSON.stringify(keys)}, JSON.stringify(k) + '\\n')
  if (k === '\\r' && typed.endsWith('/permissions')) draw(screen('cc345-permissions.json'))
  else if (k === '\\x1b[D') {
    const recent = screen('cc345-permissions-recent.json')
    const row = '  Commands auto mode recently blocked. Approving adds no rule.'
    draw(existsSync(${JSON.stringify(listed)}) ? recent.map((l) => (l.includes('No recent blocks') ? row : l)) : recent)
  } else if (k === '\\x1b') draw(screen('cc345-blocked-resumed.json'))
  else typed += k
})
`
)
mkdirSync(join(tmp, 'config', 'larp'), { recursive: true })
writeFileSync(
  join(tmp, 'config', 'larp', 'config.json'),
  JSON.stringify({ claude: process.execPath, args: ['--no-warnings', join(tmp, 'fake.mjs')], remoteControl: false, taskList: false, mcp: false, autoTitles: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(tmp, 'claude-config') }] })
)
const repo = join(tmp, 'repo')
mkdirSync(join(repo, '.git'), { recursive: true })
const SOCKET = process.env.LARP_SOCKET!
const { runDaemon } = await import('../daemon/daemon.mts')

after(() => rmTmp(tmp))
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
const typed = (): string[] => (existsSync(keys) ? readFileSync(keys, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string) : [])

await runDaemon()
await until('daemon up', () => api('GET', '/version').then(() => true, () => false))
const s = (await api<Session>('POST', '/sessions', { dir: repo, name: 'Ship release notes' })).data
await until('running', async () => (await api<Session[]>('GET', '/sessions')).data.some((x) => x.id === s.id && x.running))
await sleep(500)
// Windows: the dialog is read from the screen and driven by keys through ConPTY, which is not ported yet.
const CONPTY = { skip: process.platform === 'win32' && 'ConPTY screen reading and keys are not ported yet' }
const review = (caller?: string) => api<{ open: boolean; empty: boolean; error?: string }>('POST', `/sessions/${s.id}/review-blocks`, {}, caller)

test('a session (the manager too) cannot open the review; nothing is typed', async () => {
  const r = await review(s.id)
  assert.equal(r.code, 403)
  assert.deepEqual(typed(), [])
})

test('an empty "Recently blocked" tab: the dialog is closed again and the app hears why', CONPTY, async () => {
  const r = await review()
  assert.equal(r.code, 200, r.data.error)
  assert.deepEqual(r.data, { open: false, empty: true })
  const k = typed()
  assert.equal(k.join('').startsWith('/permissions\r'), true, JSON.stringify(k))
  assert.ok(k.includes('\x1b[D'), 'moved left to the tab')
  assert.equal(k.at(-1), '\x1b', 'closed with Esc')
})

test('a tab with blocks stays open for the user', CONPTY, async () => {
  writeFileSync(listed, '')
  writeFileSync(keys, '')
  const r = await review()
  assert.deepEqual(r.data, { open: true, empty: false })
  assert.ok(!typed().includes('\x1b'), 'not closed')
})
