// The review's commit ranges on real temp repositories: git and Mercurial, with a rename, a binary file and a
// deleted file, a range of several commits, one commit, a typed range and the working copy.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { adapterOf, findRepo, isNode, type Repo, resolveRange } from '../src/main/vcs.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'wusel-vcs-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const hasHg = spawnSync('hg', ['--version'], { stdio: 'ignore' }).status === 0
const ENV = {
  ...process.env,
  HGPLAIN: '1',
  HGUSER: 'Dev <dev@example.com>',
  GIT_AUTHOR_NAME: 'Dev',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'Dev',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  HGRCPATH: ''
}
const sh = (cwd: string, cmd: string, ...args: string[]): string => execFileSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' })
const write = (dir: string, path: string, text: string | Buffer): void => {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
}

/**
 * The same history in both systems:
 * 0 "Add files": a.txt, gone.txt, logo.bin
 * 1 "Rename a to b": a.txt -> b.txt with one line changed
 * 2 "Drop gone, change logo": gone.txt deleted, logo.bin changed
 * 3 "Add notes": notes.md
 * then uncommitted: notes.md edited, new.txt untracked.
 */
function build(vcs: 'git' | 'hg', dir: string): string[] {
  mkdirSync(dir, { recursive: true })
  const commit = (msg: string): void => void (vcs === 'git' ? sh(dir, 'git', 'commit', '-qam', msg) : sh(dir, 'hg', 'commit', '-qAm', msg))
  if (vcs === 'git') sh(dir, 'git', 'init', '-q', '-b', 'main')
  else sh(dir, 'hg', 'init')
  write(dir, 'a.txt', 'one\ntwo\nthree\n')
  write(dir, 'gone.txt', 'keep me\n')
  write(dir, 'logo.bin', Buffer.from([0x89, 0x50, 0, 1, 2]))
  if (vcs === 'git') sh(dir, 'git', 'add', '.')
  commit('Add files')
  if (vcs === 'git') sh(dir, 'git', 'mv', 'a.txt', 'b.txt')
  else sh(dir, 'hg', 'mv', 'a.txt', 'b.txt')
  write(dir, 'b.txt', 'one\nTWO\nthree\n')
  commit('Rename a to b')
  if (vcs === 'git') sh(dir, 'git', 'rm', '-q', 'gone.txt')
  else sh(dir, 'hg', 'rm', 'gone.txt')
  write(dir, 'logo.bin', Buffer.from([0x89, 0x50, 0, 9, 9]))
  commit('Drop gone, change logo')
  write(dir, 'notes.md', '# Notes\n')
  if (vcs === 'git') sh(dir, 'git', 'add', 'notes.md')
  commit('Add notes')
  write(dir, 'notes.md', '# Notes\n\nMore.\n')
  write(dir, 'new.txt', 'fresh\n')
  const log = vcs === 'git' ? sh(dir, 'git', 'log', '--reverse', '--format=%H') : sh(dir, 'hg', 'log', '-r', 'sort(all(), rev)', '-T', '{node}\n')
  return log.split('\n').filter(Boolean)
}

for (const vcs of ['git', 'hg'] as const) {
  describe(`${vcs} ranges`, { skip: vcs === 'hg' && !hasHg ? 'hg is not installed' : false }, () => {
    const dir = join(tmp, vcs)
    let nodes: string[] = []
    let repo: Repo
    const a = adapterOf({ vcs, top: dir, dir })
    const files = async (from: string, to: string | null): Promise<string[]> =>
      (await a.diff(repo, from, to))!.files.map((f) => `${f.status[0].toUpperCase()} ${f.oldPath ? `${f.oldPath} -> ` : ''}${f.path}${f.binary ? ' (binary)' : ''}`)

    test('finds the repository from a subfolder, nearest first', async () => {
      nodes = build(vcs, dir)
      mkdirSync(join(dir, 'sub'), { recursive: true })
      assert.deepEqual(await findRepo(join(dir, 'sub')), { vcs, top: dir, dir: join(dir, 'sub') })
      repo = (await findRepo(dir))!
      assert.equal(repo.vcs, vcs)
      assert.equal(nodes.length, 4)
      assert.ok(nodes.every(isNode))
    })

    test('the log lists the newest commits first, with subjects', async () => {
      const log = await a.log(repo, 30)
      assert.deepEqual(
        log.map((c) => c.subject),
        ['Add notes', 'Drop gone, change logo', 'Rename a to b', 'Add files']
      )
      assert.equal(log[0].node, nodes[3])
      assert.equal(log[0].short.length, vcs === 'hg' ? 12 : 7)
      assert.equal(log[3].parents.length, 0)
      assert.equal(log[0].author, 'Dev')
    })

    test('a range of several commits shows all its files: rename, delete, binary, added', async () => {
      const { range, commits } = await resolveRange(repo, { kind: 'range', a: nodes[1], b: nodes[3] })
      assert.equal(range.from, nodes[0])
      assert.equal(range.to, nodes[3])
      assert.deepEqual(
        commits.map((c) => c.subject),
        ['Rename a to b', 'Drop gone, change logo', 'Add notes']
      )
      assert.match(range.label, /^3 commits, \w+ to \w+$/)
      assert.deepEqual(await files(range.from, range.to), ['R a.txt -> b.txt', 'D gone.txt', 'M logo.bin (binary)', 'A notes.md'])
      const diff = (await a.diff(repo, range.from, range.to))!.files
      const b = diff.find((f) => f.path === 'b.txt')!
      assert.deepEqual(
        b.hunks[0].lines.filter((l) => l.kind !== 'ctx').map((l) => [l.kind, l.text, l.old, l.new]),
        [
          ['del', 'two', 2, null],
          ['add', 'TWO', null, 2]
        ]
      )
      assert.deepEqual(diff.find((f) => f.path === 'gone.txt')!.hunks[0].lines[0], { kind: 'del', text: 'keep me', old: 1, new: null })
    })

    test('one commit, and stepping through a range commit by commit', async () => {
      const { range } = await resolveRange(repo, { kind: 'commit', a: nodes[2] })
      assert.equal(range.kind, 'commit')
      assert.equal(range.from, nodes[1])
      assert.deepEqual(await files(range.from, range.to), ['D gone.txt', 'M logo.bin (binary)'])
      const steps = await a.commits(repo, nodes[0], nodes[3])
      const each = []
      for (const c of steps) each.push(await files(await a.parent(repo, c.node), c.node))
      assert.deepEqual(each, [['R a.txt -> b.txt'], ['D gone.txt', 'M logo.bin (binary)'], ['A notes.md']])
    })

    test('the root commit diffs against nothing', async () => {
      const { range } = await resolveRange(repo, { kind: 'commit', a: nodes[0] })
      assert.deepEqual(await files(range.from, range.to), ['A a.txt', 'A gone.txt', 'A logo.bin (binary)'])
    })

    test('since a commit: the commits after it and the uncommitted changes, untracked files included', async () => {
      const { range, commits } = await resolveRange(repo, { kind: 'since', a: nodes[3] })
      assert.equal(range.to, null)
      assert.equal(commits.length, 1)
      assert.deepEqual(await files(range.from, null), ['A new.txt', 'A notes.md'])
      const notes = (await a.diff(repo, nodes[3], null))!.files
      assert.deepEqual(
        notes.map((f) => [f.path, f.added, f.untracked]),
        [
          ['new.txt', 1, true],
          ['notes.md', 2, false]
        ]
      )
    })

    test('typed ranges: A..B after A, A.. with the working copy, one revision, nonsense', async () => {
      const typed = await resolveRange(repo, { kind: 'text', text: `${nodes[1].slice(0, 12)}..${nodes[3].slice(0, 12)}` })
      assert.equal(typed.range.from, nodes[1])
      assert.equal(typed.commits.length, 2)
      const since = await resolveRange(repo, { kind: 'text', text: `${nodes[2].slice(0, 12)}..` })
      assert.equal(since.range.kind, 'since')
      assert.equal(since.range.from, nodes[2])
      const one = await resolveRange(repo, { kind: 'text', text: nodes[1].slice(0, 12) })
      assert.equal(one.range.kind, 'commit')
      assert.equal(one.range.to, nodes[1])
      await assert.rejects(resolveRange(repo, { kind: 'text', text: '--output=/tmp/x' }), /Not a revision/)
      await assert.rejects(resolveRange(repo, { kind: 'text', text: 'no-such-thing' }), /No revision/)
      await assert.rejects(resolveRange(repo, { kind: 'commit', a: 'HEAD' }), /Not a commit/)
    })

    test('the working copy against its base, and a file at a commit', async () => {
      const { range } = await resolveRange(repo, { kind: 'worktree' })
      assert.equal(range.kind, 'worktree')
      assert.equal(range.to, null)
      assert.equal(await a.show(repo, nodes[0], 'a.txt'), 'one\ntwo\nthree\n')
      assert.equal(await a.head(repo), nodes[3])
    })

    test('paths are relative to a session in a subfolder', async () => {
      write(dir, 'sub/s.txt', 'in sub\n')
      const sub: Repo = { vcs, top: dir, dir: join(dir, 'sub') }
      assert.deepEqual(
        (await a.diff(sub, nodes[3], null))!.files.map((f) => f.path),
        ['s.txt']
      )
    })
  })
}
