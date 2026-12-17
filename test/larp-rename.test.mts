// The move from wusel's names to LARP's: an old home with config (Electron's data included), state, data and
// cache folders, a token file, the browser panel's partitions, env vars, localStorage keys and the session MCP
// config moves over once; a second run does nothing. The old names that transcripts and repositories still
// carry are read too.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { hostname } from 'node:os'
import { join, relative } from 'node:path'
import { after, test } from 'node:test'
import { appEnv } from '../shared/env.mts'
import { keyringName, listening, migrateFromWusel, oldAppRunning } from '../shared/migrate.mts'
import { panelCallArgs } from '../shared/panel.mts'
import type { Session } from '../shared/protocol.ts'
import { reviewShowArgs } from '../shared/review.mts'
import { isHelperNote, NOTE_PREFIX } from '../shared/subsessions.mts'
import { KEYRING_NAME, APP_NAME, APP_ID } from '../shared/brand.mts'
import { renameKeys } from '../src/renderer/src/lib/larp-rename.mts'
import { repoRules } from '../daemon/sessions.mts'
import { rmTmp } from './rm-tmp.mts'

// wusel never ran on Windows: its daemon listened on a unix socket and its homes are Linux homes.
const LINUX_ONLY = { skip: process.platform === 'win32' && 'the wusel move is Linux-only' }

const root = join(tmp, 'homes')
after(() => rmTmp(tmp))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** Every file under `dir` with its content, for "nothing changed". */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = lstatSync(p)
      if (st.isDirectory()) walk(p)
      else out[relative(dir, p)] = st.isSymbolicLink() ? '<link>' : readFileSync(p, 'utf8')
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

interface Home {
  home: string
  env: NodeJS.ProcessEnv
  config: string
  state: string
  data: string
  cache: string
  run: string
}

function makeHome(name: string): Home {
  const home = join(root, name)
  const h: Home = {
    home,
    config: join(home, '.config'),
    state: join(home, '.local/state'),
    data: join(home, '.local/share'),
    cache: join(home, '.cache'),
    run: join(home, 'run'),
    env: {}
  }
  h.env = { HOME: home, XDG_CONFIG_HOME: h.config, XDG_STATE_HOME: h.state, XDG_DATA_HOME: h.data, XDG_CACHE_HOME: h.cache, XDG_RUNTIME_DIR: h.run }
  mkdirSync(h.run, { recursive: true, mode: 0o700 })
  return h
}

/** What wusel left on disk: its config (with Electron's data), state, board data and cache. */
function oldLayout(h: Home, session?: Session): void {
  const c = join(h.config, 'wusel')
  write(join(c, 'config.json'), JSON.stringify({ model: 'opus' }))
  write(
    join(c, 'trackers.json'),
    JSON.stringify({
      trackers: [
        { id: 'jira', kind: 'jira', name: 'Jira', site: 'https://acme.example', email: 'dev@example.com', board: 1, jql: '', backlogJql: null, prefixes: ['ACME'], tokenFile: join(c, 'jira.token') },
        { id: 'quest', kind: 'quest', name: 'QUEST', url: 'https://quest.example', board: null, prefixes: ['QU'], tokenFile: '~/.config/wusel/quest.token' },
        { id: 'own', kind: 'quest', name: 'Own', url: 'https://own.example', board: null, prefixes: ['OW'], tokenFile: '~/tokens/own.token' }
      ]
    })
  )
  write(join(c, 'jira.token'), 'jira-token\n')
  write(join(c, 'quest.token'), 'quest-token\n')
  write(join(c, 'secrets.json'), JSON.stringify({ jira: { token: 'CIPHER' } }))
  write(join(c, 'Local Storage/leveldb/000003.log'), 'larp.intro=done')
  write(join(c, 'Partitions/wusel-browser/Cookies'), 'cookie-db')
  write(join(c, 'Partitions/wusel-app-microsoft/Cookies'), 'ms-cookie-db')
  write(join(c, 'Partitions/other/Cookies'), 'other')
  const s = join(h.state, 'wusel')
  write(join(s, 'sessions.json'), JSON.stringify(session ? [session] : []))
  write(join(s, 'app.json'), JSON.stringify({ theme: 'dark', zoom: 1 }))
  // The session MCP config of the old daemon: server `wusel`, socket in WUSEL_SOCKET.
  write(join(s, 'mcp.json'), JSON.stringify({ mcpServers: { wusel: { command: 'node', args: ['cli.mts', 'mcp'], env: { WUSEL_SOCKET: join(h.run, 'wusel.sock') } } } }))
  write(join(s, 'reviews/s1.json'), '{}')
  write(join(h.data, 'wusel/board/jira.json'), '{"issues":[]}')
  write(join(h.cache, 'wusel/usage.json'), '[]')
}

test('an old home moves to larp once, with partitions, token files and the keyring name; a second run does nothing', LINUX_ONLY, () => {
  const h = makeHome('once')
  oldLayout(h)
  const before = tree(join(h.config, 'wusel'))
  const lines: string[] = []
  const r = migrateFromWusel({ env: h.env, home: h.home, log: (l) => lines.push(l) })
  assert.equal(r.moved.length, 4)
  assert.deepEqual(r.both, [])
  for (const base of [h.config, h.state, h.data, h.cache]) {
    assert.ok(!existsSync(join(base, 'wusel')), `${base}/wusel is gone`)
    assert.ok(existsSync(join(base, 'larp')), `${base}/larp is there`)
  }
  const c = join(h.config, 'larp')
  assert.equal(readFileSync(join(c, 'Local Storage/leveldb/000003.log'), 'utf8'), before['Local Storage/leveldb/000003.log'])
  assert.equal(readFileSync(join(c, 'Partitions/larp-browser/Cookies'), 'utf8'), 'cookie-db')
  assert.equal(readFileSync(join(c, 'Partitions/larp-app-microsoft/Cookies'), 'utf8'), 'ms-cookie-db')
  assert.equal(readFileSync(join(c, 'Partitions/other/Cookies'), 'utf8'), 'other')
  assert.equal(keyringName(c, KEYRING_NAME), 'wusel', 'safeStorage keeps reading the key it made as wusel')
  const trackers = JSON.parse(readFileSync(join(c, 'trackers.json'), 'utf8')).trackers
  assert.equal(trackers[0].tokenFile, join(c, 'jira.token'))
  assert.equal(trackers[1].tokenFile, join(c, 'quest.token'))
  assert.equal(trackers[2].tokenFile, '~/tokens/own.token', 'a token file outside the config folder stays')
  assert.equal(readFileSync(trackers[1].tokenFile, 'utf8'), 'quest-token\n')
  assert.equal(readFileSync(join(h.state, 'larp/sessions.json'), 'utf8'), '[]')
  assert.equal(readFileSync(join(h.data, 'larp/board/jira.json'), 'utf8'), '{"issues":[]}')
  assert.equal(readFileSync(join(h.cache, 'larp/usage.json'), 'utf8'), '[]')

  const snapshot = [h.config, h.state, h.data, h.cache].map((b) => tree(join(b, 'larp')))
  const again = migrateFromWusel({ env: h.env, home: h.home, log: (l) => lines.push(l) })
  assert.deepEqual(again, { moved: [], both: [], held: [] })
  assert.deepEqual([h.config, h.state, h.data, h.cache].map((b) => tree(join(b, 'larp'))), snapshot)
})

test('a fresh home moves nothing and keeps the keyring under the new name', () => {
  const h = makeHome('fresh')
  assert.deepEqual(migrateFromWusel({ env: h.env, home: h.home, log: () => {} }), { moved: [], both: [], held: [] })
  assert.equal(keyringName(join(h.config, APP_ID), KEYRING_NAME), 'LARP')
})

test('both old and new: the new one is used, the old one stays, with a warning', () => {
  const h = makeHome('both')
  oldLayout(h)
  write(join(h.state, 'larp/sessions.json'), '[{"id":"new"}]')
  const lines: string[] = []
  const r = migrateFromWusel({ env: h.env, home: h.home, log: (l) => lines.push(l) })
  assert.deepEqual(r.both, [[join(h.state, 'wusel'), join(h.state, 'larp')]])
  assert.equal(readFileSync(join(h.state, 'larp/sessions.json'), 'utf8'), '[{"id":"new"}]')
  assert.equal(readFileSync(join(h.state, 'wusel/sessions.json'), 'utf8'), '[]')
  assert.ok(lines.some((l) => l.includes('both') && l.includes(join(h.state, 'larp'))))
  // The others moved as usual.
  assert.ok(existsSync(join(h.config, 'larp/config.json')))
})

test('a folder the old daemon or app still uses waits', () => {
  const h = makeHome('held')
  oldLayout(h)
  const r = migrateFromWusel({ env: h.env, home: h.home, log: () => {}, holdState: true, holdConfig: true })
  assert.deepEqual(r.held, [
    [join(h.config, 'wusel'), join(h.config, 'larp')],
    [join(h.state, 'wusel'), join(h.state, 'larp')]
  ])
  assert.ok(existsSync(join(h.config, 'wusel/config.json')) && !existsSync(join(h.config, 'larp')))
  assert.ok(existsSync(join(h.state, 'wusel/sessions.json')) && !existsSync(join(h.state, 'larp')))
  assert.ok(existsSync(join(h.data, 'larp/board')))
})

test('the old app counts as running while its SingletonLock names a live process here', () => {
  const dir = join(root, 'lock')
  mkdirSync(dir, { recursive: true })
  assert.equal(oldAppRunning(dir), false)
  symlinkSync(`${hostname()}-${process.pid}`, join(dir, 'SingletonLock'))
  assert.equal(oldAppRunning(dir), true)
  rmSync(join(dir, 'SingletonLock'))
  symlinkSync(`${hostname()}-999999999`, join(dir, 'SingletonLock'))
  assert.equal(oldAppRunning(dir), false, 'a stale lock')
  rmSync(join(dir, 'SingletonLock'))
  symlinkSync(`elsewhere-${process.pid}`, join(dir, 'SingletonLock'))
  assert.equal(oldAppRunning(dir), false, 'another host')
})

test('a socket counts as listening when /proc/net/unix lists it', () => {
  const table = join(root, 'unix')
  write(
    table,
    'Num       RefCount Protocol Flags    Type St Inode Path\n' +
      '0000000000000000: 00000002 00000000 00010000 0001 01 4242 /run/user/1000/wusel.sock\n' +
      '0000000000000000: 00000003 00000000 00000000 0001 03 4243\n'
  )
  assert.equal(listening('/run/user/1000/wusel.sock', table), true)
  assert.equal(listening('/run/user/1000/larp.sock', table), false)
  assert.equal(listening('/x.sock', join(root, 'missing')), false)
})

test('env: LARP_* first, the old WUSEL_* still read with a warning', () => {
  const warn = console.warn
  const said: string[] = []
  console.warn = (l: string) => void said.push(l)
  try {
    assert.equal(appEnv('EDITOR', { LARP_EDITOR: 'new', WUSEL_EDITOR: 'old' }), 'new')
    assert.equal(appEnv('BROWSER', { WUSEL_BROWSER: 'old' }), 'old')
    assert.equal(appEnv('BROWSER', { WUSEL_BROWSER: 'old' }), 'old')
    assert.equal(appEnv('DEMO', {}), undefined)
  } finally {
    console.warn = warn
  }
  assert.equal(said.length, 1, 'once per name')
  assert.match(said[0], /WUSEL_BROWSER.*LARP_BROWSER/)
})

test('localStorage: wusel.* and agentdash.* keys become larp.*, a key already there wins', () => {
  const m = new Map(
    Object.entries({ 'wusel.intro': 'done', 'wusel.draft.s1': 'old draft', 'larp.draft.s1': 'new draft', 'agentdash.draft.s2': 'oldest', layout: '{}' })
  )
  renameKeys({
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size
    }
  })
  assert.deepEqual(Object.fromEntries([...m].sort()), { 'larp.draft.s1': 'new draft', 'larp.draft.s2': 'oldest', 'larp.intro': 'done', layout: '{}' })
})

test('transcripts and repositories from before the rename still read', async () => {
  // A card from an old session's transcript (Claude Code and agy).
  assert.deepEqual(panelCallArgs({ tool: 'mcp__wusel__show_in_panel', args: { kind: 'url', url: 'https://example.com' } }), { kind: 'url', url: 'https://example.com' })
  assert.deepEqual(panelCallArgs({ tool: 'mcp__larp__show_in_panel', args: { kind: 'url', url: 'https://example.com' } }), { kind: 'url', url: 'https://example.com' })
  assert.deepEqual(panelCallArgs({ tool: 'call_mcp_tool', args: { ServerName: '"wusel"', ToolName: 'show_in_panel', Arguments: '{"kind":"task","task":"b1"}' } }), { kind: 'task', task: 'b1' })
  assert.equal(panelCallArgs({ tool: 'mcp__other__show_in_panel', args: {} }), null)
  assert.deepEqual(reviewShowArgs({ tool: 'mcp__wusel__review_show', args: { range: 'HEAD' } }), { range: 'HEAD' })
  // A lead's note typed in before the rename.
  assert.ok(NOTE_PREFIX.startsWith('[larp] '))
  assert.ok(isHelperNote('[wusel] Your helper session "Fix" (h1) finished its turn.'))
  // A repository's gates.json in its old folder, and the new folder first.
  const repo = join(root, 'repo')
  write(join(repo, '.wusel/gates.json'), JSON.stringify({ approve: { merge: 'ci-green' } }))
  const warn = console.warn
  console.warn = () => {}
  try {
    assert.deepEqual((await repoRules(repo))?.approve, { merge: 'ci-green' })
    write(join(repo, '.larp/gates.json'), JSON.stringify({ approve: { merge: 'always' } }))
    assert.deepEqual((await repoRules(repo))?.approve, { merge: 'always' })
  } finally {
    console.warn = warn
  }
})

// ---- The daemon on an old home: it moves the folders, writes the session MCP config under the new name and
// resumes the session that ran when the old daemon stopped. A second start moves nothing.

const CLI = join(import.meta.dirname, '..', 'daemon', 'cli.mts')

function api<T>(socket: string, path: string): Promise<T> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: socket, method: 'GET', path }, (res) => {
      let raw = ''
      res.on('data', (c) => (raw += c))
      res.on('end', () => ok(JSON.parse(raw) as T))
    })
    req.on('error', fail)
    req.end()
  })
}

/** A daemon of the new build on this home; resolves once its socket answers. */
async function daemon(h: Home): Promise<{ stop: () => Promise<void>; out: () => string }> {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, ...h.env }
  const p = spawn(process.execPath, ['--no-warnings', CLI, 'daemon'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout.on('data', (d) => (out += d))
  p.stderr.on('data', (d) => (out += d))
  const socket = join(h.run, 'larp.sock')
  for (let i = 0; i < 200; i++) {
    if (p.exitCode !== null) throw new Error(`daemon ended: ${out}`)
    if (await api(socket, '/sessions').then(() => true, () => false)) break
    await sleep(50)
  }
  return {
    out: () => out,
    stop: () =>
      new Promise((ok) => {
        if (p.exitCode !== null) return ok()
        p.once('exit', () => ok())
        p.kill('SIGTERM')
      })
  }
}

test('daemon: an old home with a running session moves over, the session resumes with the larp MCP server', LINUX_ONLY, async () => {
  const h = makeHome('daemon')
  const repo = join(h.home, 'projects/acme-shop')
  mkdirSync(repo, { recursive: true })
  const fake = join(h.home, 'claude')
  const log = join(h.home, 'claude.log')
  writeFileSync(fake, `#!/bin/sh\nprintf '%s|%s\\n' "$LARP_SESSION" "$*" >> '${log}'\nexec sleep 30\n`)
  chmodSync(fake, 0o755)
  const session: Session = {
    id: '0b1e5e55-0000-4000-8000-000000000001',
    key: 'ACME-101',
    name: 'Fix the checkout',
    dir: repo,
    prompt: null,
    createdAt: new Date().toISOString(),
    status: 'working',
    statusAt: null,
    running: true,
    remote: null,
    account: 'test',
    configDir: join(h.home, 'claude-test')
  }
  oldLayout(h, session)
  write(
    join(h.config, 'wusel/config.json'),
    JSON.stringify({ claude: fake, remoteControl: false, taskList: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir: join(h.home, 'claude-test') }] })
  )

  const d = await daemon(h)
  try {
    assert.ok(!existsSync(join(h.state, 'wusel')) && !existsSync(join(h.config, 'wusel')), d.out())
    const mcp = JSON.parse(readFileSync(join(h.state, 'larp/mcp.json'), 'utf8'))
    assert.deepEqual(Object.keys(mcp.mcpServers), ['larp'])
    assert.deepEqual(mcp.mcpServers.larp.env, { LARP_SOCKET: join(h.run, 'larp.sock') })
    assert.doesNotMatch(JSON.stringify(mcp), /WUSEL_|"wusel"|state\/wusel/)
    const list = await api<Session[]>(join(h.run, 'larp.sock'), '/sessions')
    assert.deepEqual(
      list.map((s) => [s.id, s.name]),
      [[session.id, session.name]]
    )
    for (let i = 0; i < 100 && !existsSync(log); i++) await sleep(50)
    const [who, args] = readFileSync(log, 'utf8').trim().split('|')
    assert.equal(who, session.id, 'the resumed process knows its session as LARP_SESSION')
    assert.match(args, new RegExp(`--mcp-config ${join(h.state, 'larp/mcp.json')}`))
    assert.match(args, new RegExp(`--resume ${session.id}`))
    assert.match(args, new RegExp(`--settings ${join(h.state, 'larp', session.id)}\\.settings\\.json`))
    const settings = readFileSync(join(h.state, 'larp', `${session.id}.settings.json`), 'utf8')
    assert.doesNotMatch(settings, /WUSEL_|state\/wusel/, 'hooks and status line write into the new state folder')
    assert.match(settings, /LARP_SOCKET=|larp\//)
  } finally {
    await d.stop()
  }

  const snapshot = tree(join(h.config, 'larp'))
  const again = await daemon(h)
  try {
    assert.ok(!again.out().includes('moved'), again.out())
    assert.deepEqual(tree(join(h.config, 'larp')), snapshot)
  } finally {
    await again.stop()
  }
})

test('daemon: refuses to start while the old daemon still listens', LINUX_ONLY, async () => {
  const h = makeHome('old-daemon')
  oldLayout(h)
  const old = createServer()
  await new Promise<void>((ok) => old.listen(join(h.run, 'wusel.sock'), ok))
  try {
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, ...h.env }
    const p = spawn(process.execPath, ['--no-warnings', CLI, 'daemon'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    p.stderr.on('data', (d) => (out += d))
    const code = await new Promise<number | null>((ok) => p.once('exit', ok))
    assert.notEqual(code, 0)
    assert.match(out, /wusel daemon still runs/)
    assert.ok(existsSync(join(h.state, 'wusel/sessions.json')), 'nothing moved')
    assert.ok(!existsSync(join(h.state, 'larp')))
  } finally {
    old.close()
  }
})

test('Atlas ADE retains the LARP storage and keyring identifiers', () => {
  assert.equal(APP_NAME, 'Atlas ADE')
  assert.equal(APP_ID, 'larp')
  assert.equal(KEYRING_NAME, 'LARP')
})
