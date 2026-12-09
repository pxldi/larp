// A ticket session that asks for its own worktree, in a git repo, a Mercurial repo and a plain folder: git gets
// its worktree, hg and the plain folder start in the folder itself (the repo untouched) and keep the ticket.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import { noWorktreeLine } from '../shared/branch.mts'
import { findVcsRoot } from '../shared/vcs-root.mts'

// The daemon is set up before the first test: under --test-force-exit a file that awaits after one can be cut off.
process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { ticketCheckout, worktreePath } = await import('../daemon/worktree.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const fake = join(tmp, 'claude')
writeFileSync(fake, `#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat >> "$FAKE_DIR/$WUSEL_SESSION.in"\n`)
chmodSync(fake, 0o755)
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const daemon = new Sessions(
  {
    claude: fake,
    remoteControl: false,
    args: [],
    autoCompactWindow: null,
    model: 'opus',
    effort: 'medium',
    accounts: async () => [account],
    git: { branch: async () => null, pr: async () => null },
    noteDelays: [30, 150, 400],
    settleMs: 0
  },
  () => {}
)
await daemon.load()
after(() => {
  daemon.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})

const root = realpathSync(tmp)
const hasHg = spawnSync('hg', ['--version'], { stdio: 'ignore' }).status === 0
const ENV = {
  ...process.env,
  HGPLAIN: '1',
  HGUSER: 'Dev <dev@example.com>',
  HGRCPATH: '',
  GIT_AUTHOR_NAME: 'Dev',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'Dev',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null'
}
const sh = (cwd: string, cmd: string, ...args: string[]): string => execFileSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' })

function gitRepo(name: string): string {
  const r = join(root, name)
  mkdirSync(r, { recursive: true })
  sh(r, 'git', 'init', '-q', '-b', 'main')
  writeFileSync(join(r, 'a.txt'), 'a\n')
  sh(r, 'git', 'add', '.')
  sh(r, 'git', 'commit', '-qm', 'init')
  return r
}

/** Two commits on default, a bookmark, the working copy on the first commit with an edit and an untracked file. */
function hgRepo(dir: string): string {
  mkdirSync(dir, { recursive: true })
  sh(dir, 'hg', 'init')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src', 'a.txt'), 'one\n')
  sh(dir, 'hg', 'commit', '-qAm', 'first')
  writeFileSync(join(dir, 'src', 'a.txt'), 'two\n')
  sh(dir, 'hg', 'commit', '-qm', 'second')
  sh(dir, 'hg', 'bookmark', '-q', 'mine')
  sh(dir, 'hg', 'update', '-q', '-r', '0')
  writeFileSync(join(dir, 'src', 'a.txt'), 'edited\n')
  writeFileSync(join(dir, 'new.txt'), 'x\n')
  return dir
}
/** What the user's hg working copy is: its parent, branch and bookmarks, and its status. */
const hgState = (dir: string): string =>
  [sh(dir, 'hg', 'id', '-ibB'), sh(dir, 'hg', 'status'), sh(dir, 'hg', 'bookmarks'), sh(dir, 'hg', 'branch')].join('\n')
/** Nothing was made next to the repo (a git worktree or an hg share would be). */
const siblings = (): string[] => readdirSync(root).filter((n) => n.endsWith('-wt')).sort()

test('vcs root: the nearest .git or .hg upwards, null outside both', { skip: !hasHg }, async () => {
  const g = gitRepo('rootgit')
  const h = hgRepo(join(g, 'vendor', 'lib'))
  mkdirSync(join(root, 'rootplain'))
  assert.deepEqual(await findVcsRoot(join(h, 'src')), { vcs: 'hg', top: h })
  assert.deepEqual(await findVcsRoot(g), { vcs: 'git', top: g })
  assert.equal(await findVcsRoot(join(root, 'rootplain')), null)
})

test('checkout: a git repo still gets the ticket worktree', async () => {
  const r = gitRepo('api')
  const c = await ticketCheckout(r, 'PROJ-7', 'Fix login')
  assert.ok('worktree' in c)
  assert.equal(c.worktree.path, worktreePath(r, 'PROJ-7'))
  assert.equal(c.worktree.branch, 'feat/proj-7-fix-login')
  assert.equal(sh(c.worktree.path, 'git', 'branch', '--show-current').trim(), 'feat/proj-7-fix-login')
})

test('checkout: an hg repo and its subfolders run in place, the working copy untouched', { skip: !hasHg }, async () => {
  const r = hgRepo(join(root, 'shop'))
  const before = hgState(r)
  const was = siblings()
  assert.deepEqual(await ticketCheckout(r, 'PROJ-8', 'Cart total'), { none: 'hg' })
  assert.deepEqual(await ticketCheckout(join(r, 'src'), 'PROJ-8'), { none: 'hg' })
  assert.equal(hgState(r), before, 'no update, no bookmark, no branch switch')
  assert.deepEqual(siblings(), was)
})

test('checkout: an hg repo inside a git repo gets no worktree of the outer repo', { skip: !hasHg }, async () => {
  const outer = gitRepo('mono')
  const inner = hgRepo(join(outer, 'third_party', 'lib'))
  assert.deepEqual(await ticketCheckout(inner, 'PROJ-9'), { none: 'hg' })
  assert.equal(sh(outer, 'git', 'worktree', 'list').trim().split('\n').length, 1)
  assert.equal(sh(outer, 'git', 'branch', '--list').trim(), '* main')
})

test('checkout: a plain folder runs in place', async () => {
  const d = join(root, 'notes')
  mkdirSync(d)
  assert.deepEqual(await ticketCheckout(d, 'PROJ-10'), { none: 'none' })
  assert.deepEqual(readdirSync(d), [])
})

test('start: a ticket session in an hg repo starts in the repo, keeps its key and says why', { skip: !hasHg }, async () => {
  const r = hgRepo(join(root, 'billing'))
  const before = hgState(r)
  const s = await daemon.start({ dir: r, key: 'PROJ-11', worktree: true, title: 'Invoice rounding', prompt: '/ticket PROJ-11' })
  assert.equal(s.key, 'PROJ-11')
  assert.equal(s.name, 'PROJ-11')
  assert.equal(s.dir, r)
  assert.equal(s.worktree, null)
  assert.equal(s.noWorktree, 'hg')
  assert.equal(s.running, true)
  assert.equal(noWorktreeLine(s.noWorktree), 'No worktree: hg repo, the session runs in the repo')
  assert.equal(hgState(r), before)
  assert.equal(existsSync(worktreePath(r, 'PROJ-11')), false)
})

test('start: a ticket session in a plain folder starts there too', async () => {
  const d = join(root, 'scratch')
  mkdirSync(d)
  const s = await daemon.start({ dir: d, key: 'PROJ-12', worktree: true, prompt: '/ticket PROJ-12' })
  assert.equal(s.key, 'PROJ-12')
  assert.equal(s.dir, d)
  assert.equal(s.worktree, null)
  assert.equal(s.noWorktree, 'none')
  assert.match(noWorktreeLine(s.noWorktree), /^No worktree: not a repository/)
})

test('start: a ticket session in a git repo still moves into its worktree', async () => {
  const r = gitRepo('web')
  const s = await daemon.start({ dir: r, key: 'PROJ-13', worktree: true, title: 'Header' })
  assert.equal(s.dir, worktreePath(r, 'PROJ-13'))
  assert.equal(s.worktree?.branch, 'feat/proj-13-header')
  assert.equal(s.worktree?.created, true)
  assert.equal(s.noWorktree, undefined)
})
