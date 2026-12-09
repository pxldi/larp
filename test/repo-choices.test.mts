// The repositories Changes can switch to: the session's folder, Claude Code's additional directories, the
// repositories in the project roots; each once. And a picked folder's file reads stay inside its repository.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { additionalDirs, checkRoot, repoChoices } from '../src/main/repo-choices.mts'
import { findRepo, repoText } from '../src/main/vcs.mts'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'wusel-repos-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

const hasHg = spawnSync('hg', ['--version'], { stdio: 'ignore' }).status === 0
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', HGRCPATH: '', HGPLAIN: '1' }
const sh = (cwd: string, cmd: string, ...args: string[]): string => execFileSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' })
const repo = (dir: string, vcs: 'git' | 'hg'): string => {
  mkdirSync(dir, { recursive: true })
  if (vcs === 'git') sh(dir, 'git', 'init', '-q')
  else sh(dir, 'hg', 'init')
  return dir
}

// A session working in a subfolder of its repository, an hg repository (git without hg) next to it named in
// its local settings, and a project root with that same repository, another one and a plain folder.
const home = join(tmp, 'home')
const projects = join(home, 'projects')
const app = repo(join(projects, 'shop'), 'git')
const sessionDir = join(app, 'server')
mkdirSync(join(sessionDir, '.claude'), { recursive: true })
const side = repo(join(projects, 'billing'), hasHg ? 'hg' : 'git')
const other = repo(join(projects, 'docs'), 'git')
mkdirSync(join(projects, 'notes'), { recursive: true })
writeFileSync(join(sessionDir, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['../../billing', '~/nowhere'] } }))
mkdirSync(join(home, '.claude'), { recursive: true })
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: ['~/projects/docs'] } }))

describe('repository choices', () => {
  test('additional directories from the project, local and user settings', async () => {
    assert.deepEqual(await additionalDirs(sessionDir, null, home), [side, join(home, 'nowhere'), other])
  })

  test('the session first, then added folders, then projects, each repository once', async () => {
    const list = await repoChoices({ dir: sessionDir, more: [sessionDir, null], configDir: null, roots: [projects], home })
    assert.deepEqual(
      list.map((c) => [c.name, c.from, c.vcs, c.dir]),
      [
        ['shop/server', 'session', 'git', sessionDir],
        ['billing', 'added', hasHg ? 'hg' : 'git', side],
        ['docs', 'added', 'git', other]
      ]
    )
  })

  test('a picked folder must be an absolute folder', async () => {
    assert.equal(await checkRoot(side), side)
    await assert.rejects(checkRoot('relative/path'))
    await assert.rejects(checkRoot(join(tmp, 'missing')))
    await assert.rejects(checkRoot(42))
  })

  test('reading a file of a picked repository stays inside it', async () => {
    writeFileSync(join(side, 'a.ts'), 'one\n')
    writeFileSync(join(tmp, 'secret.txt'), 'no\n')
    symlinkSync(join(tmp, 'secret.txt'), join(side, 'link.txt'))
    const r = (await findRepo(side))!
    assert.deepEqual(await repoText(r, 'a.ts'), { kind: 'text', text: 'one\n' })
    assert.deepEqual(await repoText(r, 'gone.ts'), { kind: 'missing' })
    assert.deepEqual(await repoText(r, '../docs/x'), { kind: 'missing' })
    assert.deepEqual(await repoText(r, 'link.txt'), { kind: 'other' })
    assert.deepEqual(await repoText(r, '/etc/hostname'), { kind: 'other' })
  })
})
