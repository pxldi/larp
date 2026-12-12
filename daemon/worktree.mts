// A git worktree per ticket: work on PROJ-123 happens in <repo>-proj123-wt on its own branch, next to the
// repo, so several tickets run side by side without stepping on each other's checkout.
// Mercurial repos and plain folders get no copy: the session runs in the folder as it is (see ticketCheckout).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { branchName, type NoWorktree } from '../shared/branch.mts'
import { gitPath } from '../shared/paths.mts'
import { findVcsRoot } from '../shared/vcs-root.mts'

export { branchName }

export interface Worktree {
  path: string
  branch: string
  /** The main checkout it belongs to. */
  repo: string
  /** Made for this session (and so offered for removal with it). */
  created: boolean
}

function git(cwd: string, args: string[], timeout = 20_000): Promise<string> {
  return new Promise((ok, fail) =>
    execFile(
      'git',
      args,
      {
        cwd,
        timeout,
        // Never wait for a password or a hardware key touch: without an open connection the fetch just fails.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=5' }
      },
      (err, stdout, stderr) => (err ? fail(new Error((stderr || err.message).trim())) : ok(stdout.trim()))
    )
  )
}

export function worktreePath(repo: string, key: string): string {
  return join(dirname(repo), `${basename(repo)}-${key.toLowerCase().replace(/-/g, '')}-wt`)
}

/**
 * The checkout a ticket session should run in. A folder that already is a linked worktree is used as it is;
 * a main checkout gets (or reuses) the ticket's worktree next to it.
 */
export async function prepare(dir: string, key: string, title?: string | null, from?: string | null): Promise<Worktree> {
  const top = gitPath(await git(dir, ['rev-parse', '--show-toplevel']))
  const gitDir = resolve(top, await git(dir, ['rev-parse', '--git-dir']))
  const common = resolve(top, await git(dir, ['rev-parse', '--git-common-dir']))
  if (gitDir !== common) {
    const branch = await git(top, ['branch', '--show-current']).catch(() => '')
    return { path: top, branch, repo: dirname(common), created: false }
  }
  const repo = top
  const path = worktreePath(repo, key)
  const list = await git(repo, ['worktree', 'list', '--porcelain'])
  const known = list.split('\n\n').find((b) => gitPath(b.match(/^worktree (.+)$/m)?.[1] ?? '') === path)
  if (known) {
    const branch = known.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? ''
    return { path, branch, repo, created: false }
  }
  if (existsSync(path)) throw new Error(`${path} exists but is not a worktree of ${basename(repo)}`)

  // A branch for this ticket may exist already (fix/proj-123-…, made by hand or an earlier session).
  const k = key.toLowerCase()
  const branches = (await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])).split('\n')
  const existing = branches.find((b) => b === branchName(key, title)) ?? branches.find((b) => new RegExp(`(^|/)${k}(-|$)`).test(b))
  if (existing) {
    await git(repo, ['worktree', 'add', path, existing])
    return { path, branch: existing, repo, created: true }
  }
  await git(repo, ['fetch', '--quiet', 'origin'], 12_000).catch(() => {})
  // `from`: the branch a lead named (its remote copy when there is one), else origin's default branch.
  const named = from ? await git(repo, ['rev-parse', '--verify', '--quiet', `origin/${from}`]).then(() => `origin/${from}`, () => from) : null
  const base = named ?? (await git(repo, ['rev-parse', '--abbrev-ref', 'origin/HEAD']).catch(() => 'HEAD'))
  const branch = branchName(key, title)
  await git(repo, ['worktree', 'add', '--no-track', '-b', branch, path, base])
  return { path, branch, repo, created: true }
}

/**
 * Git gets the ticket's worktree; hg and plain folders run in place, since `hg share` needs an extension that is
 * off by default and its help warns that history edits break shares.
 */
export async function ticketCheckout(
  dir: string,
  key: string,
  title?: string | null,
  from?: string | null
): Promise<{ worktree: Worktree } | { none: NoWorktree }> {
  const root = await findVcsRoot(resolve(dir))
  if (root?.vcs === 'git') return { worktree: await prepare(dir, key, title, from) }
  return { none: root ? 'hg' : 'none' }
}

/** Remove a worktree; refuses when it has changes that are not committed. */
export async function remove(w: Worktree): Promise<void> {
  const dirty = await git(w.path, ['status', '--porcelain']).catch(() => '')
  if (dirty) throw new Error(`${basename(w.path)} has uncommitted changes; commit or discard them first`)
  await git(w.repo, ['worktree', 'remove', w.path])
}

/** Ignored files a build makes again; anything else ignored (an .env, local data) keeps a worktree in place. */
const REBUILT = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.vite|\.cache|\.parcel-cache|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.gradle)$/

/**
 * Why a worktree may not be removed by LARP on its own (the manager's Auto clean-up and Undo), or null. Only one LARP
 * made, with nothing uncommitted, nothing untracked and no ignored file a build would not make again.
 */
export async function notRemovable(w: Worktree): Promise<string | null> {
  if (!w.created) return `${basename(w.path)} was not made by LARP`
  if (!existsSync(w.path)) return `${basename(w.path)} is gone`
  const dirty = await git(w.path, ['status', '--porcelain']).catch(() => null)
  if (dirty === null) return `${basename(w.path)} could not be read`
  if (dirty) return `${basename(w.path)} has uncommitted changes`
  const ignored = (await git(w.path, ['status', '--porcelain', '--ignored']).catch(() => ''))
    .split('\n')
    .filter((l) => l.startsWith('!! '))
    .map((l) => l.slice(3).replace(/\/$/, ''))
    .filter((p) => !p.split('/').some((part) => REBUILT.test(part)))
  if (ignored.length) return `${basename(w.path)} has ignored files (${ignored.slice(0, 3).join(', ')})`
  return null
}

/** Put a removed worktree back on its branch (the branch was never deleted). */
export async function restore(w: Worktree): Promise<void> {
  if (existsSync(w.path)) throw new Error(`${w.path} exists`)
  await git(w.repo, ['worktree', 'add', w.path, w.branch])
}
