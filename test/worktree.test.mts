// Worktrees per ticket, against throwaway repositories.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { after, test } from 'node:test'
import { branchName, prepare, remove, worktreePath } from '../daemon/worktree.mts'

const root = mkdtempSync(join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), 'adwt-'))
after(() => rmSync(root, { recursive: true, force: true }))
const git = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

function repo(name: string): string {
  const r = join(root, name)
  execFileSync('git', ['init', '-q', '-b', 'main', r])
  git(r, 'config', 'user.email', 't@t')
  git(r, 'config', 'user.name', 't')
  writeFileSync(join(r, 'a.txt'), 'a\n')
  git(r, 'add', '.')
  git(r, 'commit', '-qm', 'init')
  return r
}

test('branch names follow <type>/<key>-<slug>', () => {
  assert.equal(branchName('PROJ-123', 'Größe: Übersicht für Zähler prüfen!'), 'feat/proj-123-groesse-uebersicht-fuer-zaehler-pruefen')
  assert.equal(branchName('PROJ-9'), 'feat/proj-9')
})

test('a main checkout gets the ticket worktree next to it, and reuses it', async () => {
  const r = repo('api')
  const w = await prepare(r, 'PROJ-123', 'Login redirect')
  assert.equal(w.path, worktreePath(r, 'PROJ-123'))
  assert.ok(w.path.endsWith(`${sep}api-proj123-wt`))
  assert.equal(w.branch, 'feat/proj-123-login-redirect')
  assert.ok(w.created)
  assert.equal(git(w.path, 'branch', '--show-current'), w.branch)
  const again = await prepare(r, 'PROJ-123', 'whatever')
  assert.equal(again.path, w.path)
  assert.equal(again.created, false)
  // Started inside the worktree: used as it is.
  const inside = await prepare(w.path, 'PROJ-123')
  assert.equal(inside.path, w.path)
  assert.equal(inside.repo, r)
})

test('any tracker prefix works for worktrees and branches, and tickets of two trackers stay apart', async () => {
  assert.equal(branchName('DD-12', 'Reroll the dice'), 'feat/dd-12-reroll-the-dice')
  const r = repo('game')
  const a = await prepare(r, 'DD-12', 'Reroll')
  const b = await prepare(r, 'PROJ-12', 'Reroll')
  assert.ok(a.path.endsWith(`${sep}game-dd12-wt`))
  assert.ok(b.path.endsWith(`${sep}game-proj12-wt`))
  assert.equal(a.branch, 'feat/dd-12-reroll')
  assert.equal(b.branch, 'feat/proj-12-reroll')
  // A branch of the other tracker's ticket with the same number is not picked up.
  git(r, 'branch', 'fix/wsl-3-old')
  assert.equal((await prepare(r, 'DD-3')).branch, 'feat/dd-3')
})

test('an existing branch for the ticket is used', async () => {
  const r = repo('svc')
  git(r, 'branch', 'fix/proj-12-broken-upload')
  const w = await prepare(r, 'PROJ-12', 'Broken upload')
  assert.equal(w.branch, 'fix/proj-12-broken-upload')
})

test('removing refuses a dirty worktree', async () => {
  const r = repo('dirty')
  const w = await prepare(r, 'PROJ-1', 'x')
  writeFileSync(join(w.path, 'new.txt'), 'x')
  await assert.rejects(remove(w), /uncommitted/)
  rmSync(join(w.path, 'new.txt'))
  await remove(w)
  assert.equal(existsSync(w.path), false)
})
