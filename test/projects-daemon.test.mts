// The daemon's side of projects: a session's main checkout (Session.repo) for worktrees, the hand-picked project
// and what a deleted project leaves behind.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent } from '../shared/protocol.ts'
import { mainCheckout } from '../daemon/git.mts'

const { Sessions } = await import('../daemon/sessions.mts')
const fake = join(tmp, 'claude')
writeFileSync(fake, `#!/bin/sh\nwhile :; do sleep 0.05; done\n`)
chmodSync(fake, 0o755)
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args], { cwd, encoding: 'utf8' })

test('mainCheckout: the same main checkout for the repo, a folder in it and a linked worktree; null outside git', async () => {
  const repo = join(tmp, 'acme-api')
  mkdirSync(join(repo, 'src'), { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), '# acme-api\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'start')
  git(repo, 'worktree', 'add', '-q', '-b', 'hotfix', join(tmp, 'acme-api-hotfix'))
  assert.equal(await mainCheckout(repo), repo)
  assert.equal(await mainCheckout(join(repo, 'src')), repo)
  assert.equal(await mainCheckout(join(tmp, 'acme-api-hotfix')), repo)
  const plain = join(tmp, 'plain')
  mkdirSync(plain)
  assert.equal(await mainCheckout(plain), null)
})

test('sessions: repo is looked up with the branch, a hand-picked project is kept, and a deleted one is dropped', async () => {
  const events: DaemonEvent[] = []
  const dir = join(tmp, 'work')
  mkdirSync(dir, { recursive: true })
  const a = new Sessions(
    {
      claude: fake,
      remoteControl: false,
      args: [],
      autoCompactWindow: 250_000,
      model: 'opus',
      effort: 'medium',
      accounts: async () => [account],
      git: { branch: async () => 'feature', pr: async () => null, repo: async () => '/srv/acme-api' },
      settleMs: 0
    },
    (e) => events.push(e)
  )
  running.push(a)
  await a.load()
  const s = await a.start({ dir, prompt: '' })
  const t = await a.start({ dir, prompt: '' })
  await a.refreshGit(s)
  assert.equal(s.repo, '/srv/acme-api')
  assert.equal(s.branch, 'feature')
  a.setProject(s, 'p1')
  a.setProject(t, null)
  assert.equal(s.project, 'p1')
  assert.equal(t.project, null)
  const before = events.length
  a.dropProject('p1')
  assert.equal('project' in s, false)
  // Only the session that was in it changes.
  assert.deepEqual(events.slice(before).map((e) => e.type === 'session' && e.session.id), [s.id])
  a.setProject(t, undefined)
  assert.equal('project' in t, false)
})
