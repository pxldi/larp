// Projects (shared/projects.mts, daemon/projects.mts): which project a session is in, the first-run suggestion,
// projects.json kept like sessions.json, and `larp ls --project`.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import { byFolder, inside, membership, nextColor, normFolder, parseProjects, type Project, repoRoot, suggestProjects } from '../shared/projects.mts'
import { Projects } from '../daemon/projects.mts'

const dir = mkdtempSync(join(tmpdir(), 'larp-projects-'))
test.after(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(tmp, { recursive: true, force: true })
})

const H = '/home/demo'
const proj = (id: string, folders: string[], order = 0, extra: Partial<Project> = {}): Project => ({ id, name: id, color: 'blue', folders, order, ...extra })
const sess = (id: string, d: string, extra: Partial<Session> = {}): Session =>
  ({ id, key: null, name: id, dir: d, prompt: null, createdAt: '2026-12-01T10:00:00Z', status: 'waiting', statusAt: null, running: true, remote: null, ...extra }) as Session

test('normFolder: ~ expanded, dots resolved, no trailing slash; a relative path is refused', () => {
  assert.equal(normFolder('~/projects/acme-web/', H), '/home/demo/projects/acme-web')
  assert.equal(normFolder('~', H), '/home/demo')
  assert.equal(normFolder('/a/./b/../c//', H), '/a/c')
  assert.equal(normFolder('/', H), '/')
  assert.equal(normFolder('projects/acme', H), null)
  assert.equal(normFolder('~other/x', H), null)
})

test('inside: whole path segments only, so a ticket worktree beside the repo is not inside it', () => {
  assert.equal(inside('/p/acme-api', '/p/acme-api'), true)
  assert.equal(inside('/p/acme-api/src', '/p/acme-api'), true)
  assert.equal(inside('/p/acme-api-acme104-wt', '/p/acme-api'), false)
  assert.equal(inside('/p/acme-api/', '/p/acme-api/'), true)
  assert.equal(inside('/anything', '/'), true)
})

test('Windows folders: any slash and drive case go in, C:\\x\\y comes out; inside ignores case and slash kind', () => {
  const home = 'C:\\Users\\demo'
  assert.equal(normFolder('c:/Users/demo/acme-web/', home), 'C:\\Users\\demo\\acme-web')
  assert.equal(normFolder('C:\\Users\\demo\\acme-web\\..\\acme-api', home), 'C:\\Users\\demo\\acme-api')
  assert.equal(normFolder('~\\acme-web', home), 'C:\\Users\\demo\\acme-web')
  assert.equal(normFolder('~/acme-web', home), 'C:\\Users\\demo\\acme-web')
  assert.equal(normFolder('\\\\nas\\share\\acme', home), '\\\\nas\\share\\acme')
  assert.equal(normFolder('~\\acme-web', H), null)
  assert.equal(inside('c:/users/demo/acme-api/src', 'C:\\Users\\demo\\acme-api'), true)
  assert.equal(inside('C:\\Users\\demo\\acme-api-acme104-wt', 'C:\\Users\\demo\\acme-api'), false)
})

test('the longest folder that holds the session wins, whatever the order of the projects', () => {
  const ps = [proj('all', ['/p'], 0), proj('web', ['/p/acme-web'], 1), proj('deep', ['/p/acme-web/packages/ui'], 2)]
  assert.equal(byFolder(sess('a', '/p/acme-web/src'), ps), 'web')
  assert.equal(byFolder(sess('b', '/p/acme-web/packages/ui/button'), ps), 'deep')
  assert.equal(byFolder(sess('c', '/p/velox'), ps), 'all')
  assert.equal(byFolder(sess('d', '/elsewhere'), ps), null)
  // Two projects on the same folder: the one higher in the list.
  assert.equal(byFolder(sess('e', '/q/x'), [proj('two', ['/q'], 1), proj('one', ['/q'], 0)]), 'one')
})

test('worktrees: a ticket worktree by its repo, a plain git worktree by its main checkout, a moved session by its cwd', () => {
  const ps = [proj('api', ['/p/acme-api']), proj('web', ['/p/acme-web'], 1)]
  const ticket = sess('t', '/p/acme-api-acme104-wt', { worktree: { path: '/p/acme-api-acme104-wt', branch: 'ACME-104', repo: '/p/acme-api', created: true } })
  assert.equal(byFolder(ticket, ps), 'api')
  assert.equal(byFolder(sess('w', '/p/acme-api-hotfix', { repo: '/p/acme-api' }), ps), 'api')
  assert.equal(byFolder(sess('w2', '/p/acme-api-hotfix'), ps), null)
  assert.equal(byFolder(sess('m', '/tmp/scratch', { cwd: '/p/acme-web/src' }), ps), 'web')
})

test('membership: a hand-picked project beats the folders, null is Other, a gone project counts as none', () => {
  const ps = [proj('api', ['/p/acme-api']), proj('web', ['/p/acme-web'], 1)]
  const list = [
    sess('auto', '/p/acme-api'),
    sess('moved', '/p/acme-api', { project: 'web' }),
    sess('other', '/p/acme-api', { project: null }),
    sess('stale', '/p/acme-api', { project: 'gone' }),
    sess('none', '/tmp')
  ]
  const m = membership(list, ps)
  assert.deepEqual(Object.fromEntries(m), { auto: 'api', moved: 'web', other: null, stale: 'api', none: null })
})

test('membership: helpers follow their lead, down the whole chain, and stand alone without it', () => {
  const ps = [proj('api', ['/p/acme-api']), proj('web', ['/p/acme-web'], 1)]
  const list = [
    sess('lead', '/p/acme-web', { project: 'api' }),
    sess('helper', '/p/acme-web-search-wt', { parent: 'lead', worktree: { path: '/p/acme-web-search-wt', branch: 'x', repo: '/p/acme-web', created: true } }),
    sess('sub', '/tmp/x', { parent: 'helper', project: null }),
    sess('orphan', '/p/acme-web', { parent: 'removed' }),
    // A loop in the data must not hang.
    sess('a', '/p/acme-web', { parent: 'b' }),
    sess('b', '/p/acme-api', { parent: 'a' })
  ]
  const m = membership(list, ps)
  assert.equal(m.get('helper'), 'api')
  assert.equal(m.get('sub'), 'api')
  assert.equal(m.get('orphan'), 'web')
  assert.ok(m.has('a') && m.has('b'))
})

test('suggestion: one project per repo among sessions not archived, leads only, no folder-less sessions', () => {
  const list = [
    sess('1', '/p/acme-web', { repo: '/p/acme-web' }),
    sess('2', '/p/acme-web/src', { repo: '/p/acme-web' }),
    sess('3', '/p/acme-web-acme104-wt', { worktree: { path: '/p/acme-web-acme104-wt', branch: 'b', repo: '/p/acme-web', created: true }, repo: '/p/acme-web' }),
    sess('4', '/p/acme-api-hotfix', { repo: '/p/acme-api' }),
    sess('5', '/p', { repo: null }),
    sess('6', '/p/velox', { repo: '/p/velox', archived: true }),
    sess('7', '/q/helper-dir', { repo: '/q/helper-dir', parent: '1' }),
    sess('8', '/x/acme-api', { repo: '/x/acme-api' })
  ]
  assert.deepEqual(suggestProjects(list), [
    { name: 'acme-web', folders: ['/p/acme-web'] },
    { name: 'p/acme-api', folders: ['/p/acme-api'] },
    { name: 'x/acme-api', folders: ['/x/acme-api'] }
  ])
  // While a lead's repo is not known yet, nothing is suggested: its folder could be a subfolder, or no repo.
  assert.deepEqual(suggestProjects([...list, sess('new', '/p/acme-web/src')]), [])
  assert.equal(suggestProjects([...list, sess('new-archived', '/p/x', { archived: true }), sess('new-helper', '/p/y', { parent: '1' })]).length, 3)
  // A session from a daemon that has not looked for its repo yet counts by its folder.
  assert.equal(repoRoot(sess('old', '/p/acme-web')), '/p/acme-web')
})

test('parseProjects keeps good entries and fills colour and order; a wrong shape throws', () => {
  assert.deepEqual(parseProjects([{ id: 'a', name: 'A', folders: ['/a'], color: 'pink' }]), [{ id: 'a', name: 'A', color: 'blue', folders: ['/a'], order: 0 }])
  assert.throws(() => parseProjects({ projects: [] }))
  assert.throws(() => parseProjects([{ id: 'a', name: 'A', folders: '/a' }]))
  assert.throws(() => parseProjects([{ name: 'A', folders: [] }]))
  assert.equal(nextColor([proj('a', []), { ...proj('b', []), color: 'violet' }]), 'teal')
})

test('projects.json: saved whole, read back in order, events with the whole list', async () => {
  const path = join(dir, 'cfg', 'projects.json')
  const events: Project[][] = []
  const store = new Projects(path, (l) => events.push(l), H)
  await store.load()
  assert.equal(existsSync(path), false)
  const web = await store.add({ name: '  ACME   web ', folders: ['~/projects/acme-web/', '/home/demo/projects/acme-web'] })
  const api = await store.add({ name: 'ACME api', color: 'red', folders: ['/srv/acme-api'] })
  assert.equal(web.name, 'ACME web')
  assert.deepEqual(web.folders, ['/home/demo/projects/acme-web'])
  assert.equal(web.color, 'blue')
  await assert.rejects(store.add({ name: 'x', folders: ['relative/path'] }), /not an absolute path/)
  await assert.rejects(store.add({ name: ' ' }), /name missing/)
  await assert.rejects(store.update(web.id, { color: 'pink' }), /palette/)
  await store.update(web.id, { collapsed: true, name: 'Web' })
  await store.reorder([api.id])
  assert.deepEqual(store.all().map((p) => [p.name, p.order]), [['ACME api', 0], ['Web', 1]])
  assert.deepEqual(events.at(-1)!.map((p) => p.name), ['ACME api', 'Web'])
  const again = new Projects(path, () => {}, H)
  await again.load()
  assert.deepEqual(again.all(), store.all())
  assert.equal(again.all()[1].collapsed, true)
  await store.update(web.id, { collapsed: false })
  assert.equal('collapsed' in store.find(web.id)!, false)
  assert.equal(await store.remove(api.id), true)
  assert.equal(await store.remove(api.id), false)
  assert.deepEqual(store.all().map((p) => [p.name, p.order]), [['Web', 0]])
  assert.deepEqual(readdirSync(join(dir, 'cfg')).filter((f) => f.includes('.tmp')), [])
})

test('projects.json that is broken, or not a list of projects, is kept aside and the list starts empty', async () => {
  const err = console.error
  console.error = () => {}
  try {
    for (const [name, text] of [['half.json', '[{"id": "pa'], ['shape.json', '{"projects": []}']]) {
      const path = join(dir, name)
      writeFileSync(path, text)
      const store = new Projects(path, () => {}, H)
      await store.load()
      assert.deepEqual(store.all(), [])
      const aside = readdirSync(dir).filter((f) => f.startsWith(`${name}.broken-`))
      assert.equal(aside.length, 1, name)
      assert.equal(readFileSync(join(dir, aside[0]), 'utf8'), text)
      assert.equal(existsSync(path), false)
    }
  } finally {
    console.error = err
  }
})

test('close writes only when something changed', async () => {
  const path = join(dir, 'quiet', 'projects.json')
  const store = new Projects(path, () => {}, H)
  await store.load()
  store.close()
  assert.equal(existsSync(path), false)
})

test('larp ls --project: the sessions of that project, the column, "other", and an unknown name', async () => {
  // Windows has no unix sockets in Node: a named pipe there.
  const sock = process.platform === 'win32' ? `\\\\.\\pipe\\${basename(dir)}-ls` : join(dir, 'ls.sock')
  const projects = [proj('pw', ['/p/acme-web'], 0, { name: 'acme-web' }), proj('pa', ['/p/acme-api'], 1, { name: 'acme-api' })]
  const sessions = [
    sess('web-one-000', '/p/acme-web', { name: 'Fix the login' }),
    sess('api-one-000', '/p/acme-api', { name: 'Rate limit' }),
    sess('wt-00000000', '/p/acme-api-acme104-wt', { key: 'ACME-104', worktree: { path: '/p/acme-api-acme104-wt', branch: 'b', repo: '/p/acme-api', created: true } }),
    sess('loose-00000', '/tmp', { name: 'Plan the week' })
  ]
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url === '/sessions') return res.end(JSON.stringify(sessions))
    if (req.url === '/projects') return res.end(JSON.stringify(projects))
    res.statusCode = 404
    res.end('{"error":"not found"}')
  })
  await new Promise<void>((ok) => server.listen(sock, ok))
  const cli = join(import.meta.dirname, '..', 'daemon', 'cli.mts')
  const run = (...args: string[]): Promise<{ code: number | null; out: string; err: string }> =>
    new Promise((ok) => {
      const p = spawn(process.execPath, ['--no-warnings', cli, 'ls', ...args], { env: { ...process.env, LARP_SOCKET: sock, NO_COLOR: '1' } })
      let out = ''
      let err = ''
      p.stdout.on('data', (d) => (out += d))
      p.stderr.on('data', (d) => (err += d))
      p.on('close', (code) => ok({ code, out: out.replace(/\x1b\[[0-9;]*m/g, ''), err }))
    })
  try {
    const all = await run()
    assert.equal(all.code, 0)
    assert.equal(all.out.trim().split('\n').length, 4)
    assert.match(all.out, /acme-api\s+ACME-104/)
    const api = await run('--project', 'ACME-API')
    assert.equal(api.out.trim().split('\n').length, 2)
    assert.match(api.out, /Rate limit/)
    assert.match(api.out, /ACME-104/)
    assert.doesNotMatch(api.out, /Fix the login/)
    const other = await run('--project', 'other')
    assert.match(other.out, /Plan the week/)
    assert.equal(other.out.trim().split('\n').length, 1)
    const bad = await run('--project', 'nope')
    assert.equal(bad.code, 1)
    assert.match(bad.err, /no project named nope \(projects: acme-web, acme-api, other\)/)
  } finally {
    server.close()
  }
})
