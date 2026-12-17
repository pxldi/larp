import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { commonParent, DEFAULT_ROOTS, defaultNoFolder, inWorktree, missingDirs, noFolder, otherFolders, projectRoots, recentRepos, worktreeRepo } from '../src/main/repos.mts'

function home(): string {
  const h = mkdtempSync(join(tmpdir(), 'larp-repos-'))
  for (const [root, name, at] of [['projects', 'alpha', 2000], ['work/projects', 'beta', 3000], ['projects', 'plain', 4000]] as const) {
    mkdirSync(join(h, root, name), { recursive: true })
    if (name !== 'plain') {
      mkdirSync(join(h, root, name, '.git'))
      writeFileSync(join(h, root, name, '.git/index'), '')
      utimesSync(join(h, root, name, '.git/index'), at, at)
    }
  }
  return h
}

test('without projectRoots the usual folders are scanned, newest first, non-repos left out', async () => {
  const h = home()
  try {
    const roots = await projectRoots(h, join(h, '.config'))
    // Windows: Projects and projects are one folder, listed once.
    const usual = process.platform === 'win32' ? DEFAULT_ROOTS.filter((r) => r !== 'Projects') : DEFAULT_ROOTS
    assert.deepEqual(roots, usual.map((r) => join(h, r)))
    assert.deepEqual(await recentRepos(roots), [join(h, 'work/projects/beta'), join(h, 'projects/alpha')])
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})

test('projectRoots in config.json replaces the defaults and expands ~', async () => {
  const h = home()
  try {
    mkdirSync(join(h, '.config/larp'), { recursive: true })
    writeFileSync(join(h, '.config/larp/config.json'), JSON.stringify({ projectRoots: ['~/projects', '~/projects', ''] }))
    const roots = await projectRoots(h, join(h, '.config'))
    assert.deepEqual(roots, [join(h, 'projects')])
    assert.deepEqual(await recentRepos(roots), [join(h, 'projects/alpha')])
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})

test('the default folder for "No folder": the projects folder the repos share, below home only', () => {
  // resolve: on Windows the same folders with the runner's drive in front.
  const P = (p: string): string => resolve(p)
  const h = P('/home/u')
  const none = (): boolean => false
  assert.equal(commonParent([P('/home/u/projects/acme-api'), P('/home/u/projects/acme-web')], h), P('/home/u/projects'))
  assert.equal(commonParent([P('/home/u/work/projects/acme-api')], h), P('/home/u/work/projects'))
  assert.equal(commonParent([P('/home/u/work/projects/a/acme-api'), P('/home/u/work/projects/b/acme-web')], h), P('/home/u/work/projects'))
  // Folders that only meet at home, or above it, share none.
  assert.equal(commonParent([P('/home/u/projects/acme-api'), P('/home/u/code/acme-web')], h), null)
  assert.equal(commonParent([P('/home/u/acme-api')], h), null)
  assert.equal(commonParent([P('/srv/acme-api'), P('/srv/acme-web')], h), null)
  // Whole names only: /home/u/projects is no parent of /home/u/projects2.
  assert.equal(commonParent([P('/home/u/projects/acme-api'), P('/home/u/projects2/acme-web')], h), null)
  assert.equal(commonParent([], h), null)

  assert.equal(defaultNoFolder([P('/home/u/work/projects/acme-api'), P('/home/u/work/projects/acme-web')], h, none), P('/home/u/work/projects'))
  assert.equal(defaultNoFolder([P('/home/u/projects/acme-api'), P('/home/u/code/acme-web')], h, (p) => p === P('/home/u/projects')), P('/home/u/projects'))
  assert.equal(defaultNoFolder([], h, (p) => p === P('/home/u/projects')), P('/home/u/projects'))
  assert.equal(defaultNoFolder([], h, none), h)
})

test('noFolderDir in config.json wins while it exists; the default is used otherwise', async () => {
  const h = home()
  try {
    const cfg = join(h, '.config')
    // alpha and beta meet only at home, so ~/projects is the default.
    assert.deepEqual(await noFolder(h, cfg), { path: join(h, 'projects'), custom: null, auto: join(h, 'projects'), missing: false })
    mkdirSync(join(cfg, 'larp'), { recursive: true })
    mkdirSync(join(h, 'scratch'))
    writeFileSync(join(cfg, 'larp/config.json'), JSON.stringify({ noFolderDir: '~/scratch' }))
    assert.deepEqual(await noFolder(h, cfg), { path: join(h, 'scratch'), custom: join(h, 'scratch'), auto: join(h, 'projects'), missing: false })
    writeFileSync(join(cfg, 'larp/config.json'), JSON.stringify({ noFolderDir: '~/gone' }))
    assert.deepEqual(await noFolder(h, cfg), { path: join(h, 'projects'), custom: join(h, 'gone'), auto: join(h, 'projects'), missing: true })
    // With only ~/work/projects scanned, the default is the folder its repos share.
    writeFileSync(join(cfg, 'larp/config.json'), JSON.stringify({ projectRoots: ['~/work/projects'] }))
    assert.equal((await noFolder(h, cfg)).path, join(h, 'work/projects'))
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})

test('a linked worktree names its main checkout, found from its .git file', async () => {
  const h = mkdtempSync(join(tmpdir(), 'larp-wt-'))
  const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
  try {
    const p = join(h, 'projects')
    mkdirSync(p)
    for (const n of ['acme-api', 'acme-web', 'other']) {
      execFileSync('git', ['init', '-q', '-b', 'main', join(n === 'other' ? h : p, n)])
      git(join(n === 'other' ? h : p, n), 'commit', '-q', '--allow-empty', '-m', 'init')
    }
    // Named like anything: only the .git file tells.
    git(join(p, 'acme-api'), 'worktree', 'add', '-q', '-b', 'b1', join(p, 'review-copy'))
    git(join(p, 'acme-api'), 'worktree', 'add', '-q', '-b', 'b2', join(p, 'acme-api-proj7-wt'))
    // A worktree of a repo outside the scanned folder.
    git(join(h, 'other'), 'worktree', 'add', '-q', '-b', 'b3', join(p, 'other-wt'))
    mkdirSync(join(p, 'plain'))
    assert.equal(await worktreeRepo(join(p, 'review-copy')), join(p, 'acme-api'))
    assert.equal(await worktreeRepo(join(p, 'acme-api-proj7-wt')), join(p, 'acme-api'))
    assert.equal(await worktreeRepo(join(p, 'other-wt')), join(h, 'other'))
    assert.equal(await worktreeRepo(join(p, 'plain')), null)
    assert.equal(await worktreeRepo(join(p, 'acme-web')), null)
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})

test('"Other folder …" offers checkouts and session folders, never worktrees, gone folders or temp and state folders', async () => {
  const h = mkdtempSync(join(tmpdir(), 'larp-other-'))
  const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
  try {
    const p = join(h, 'projects')
    mkdirSync(p)
    for (const n of ['acme-api', 'acme-web', 'probe']) {
      execFileSync('git', ['init', '-q', '-b', 'main', join(p, n)])
      git(join(p, n), 'commit', '-q', '--allow-empty', '-m', 'init')
      // A probe an agent made has no remote: the scan alone does not offer it.
      if (n !== 'probe') git(join(p, n), 'remote', 'add', 'origin', `https://example.com/acme/${n}.git`)
    }
    utimesSync(join(p, 'acme-api/.git/index'), 1000, 1000)
    utimesSync(join(p, 'acme-web/.git/index'), 2000, 2000)
    // An agent's worktree and a ticket worktree: linked worktrees of acme-api, named like anything.
    git(join(p, 'acme-api'), 'worktree', 'add', '-q', '-b', 'b1', join(p, 'acme-groups-main'))
    git(join(p, 'acme-api'), 'worktree', 'add', '-q', '-b', 'b2', join(p, 'acme-api-acme7-wt'))
    mkdirSync(join(p, 'acme-api-acme7-wt/src'))
    mkdirSync(join(p, 'notes'))
    mkdirSync(join(h, '.local/state/larp/internal'), { recursive: true })
    mkdirSync(join(h, 'rig'))
    const seen = [
      { dir: join(p, 'notes'), at: 5_000_000 },
      // A session that ran in a folder inside a worktree.
      { dir: join(p, 'acme-api-acme7-wt/src'), at: 6_000_000 },
      // Internal state is outside the project folders.
      { dir: join(h, '.local/state/larp/internal'), at: 7_000_000 },
      { dir: join(p, 'gone'), at: 8_000_000 },
      { dir: join(h, 'rig'), at: 9_000_000 },
      // Seen again, later than its index: the later time counts.
      { dir: join(p, 'acme-api'), at: 4_000_000 },
      { dir: 'relative/path', at: 10_000_000 }
    ]
    const found = await otherFolders(seen, { roots: [p], home: h, skip: [join(h, 'rig')], temp: [] })
    assert.deepEqual(
      found.map((f) => f.dir),
      [join(p, 'notes'), join(p, 'acme-api'), join(p, 'acme-web')]
    )
    assert.equal(await inWorktree(join(p, 'acme-api-acme7-wt/src')), true)
    assert.equal(await inWorktree(join(p, 'acme-api')), false)
    assert.equal(await inWorktree(join(p, 'notes')), false)
    assert.deepEqual(await missingDirs([join(p, 'acme-web'), join(p, 'gone')]), [join(p, 'gone')])
  } finally {
    rmSync(h, { recursive: true, force: true })
  }
})
