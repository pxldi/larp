// The branch a session's folder is on and that branch's pull request, for the sidebar. Both fail quietly:
// a folder outside git, a repo that is not on GitHub or a missing `gh` just show nothing.
import { execFile } from 'node:child_process'
import { basename, dirname } from 'node:path'
import type { CiState, HelperFacts, PullRequest } from '../shared/protocol.ts'
import { gitPath } from '../shared/paths.mts'

export type { HelperFacts }

/** `anyExit`: keep the output of a command that exits non-zero on purpose (`gh pr checks` with failing checks). */
function run(cmd: string, args: string[], cwd: string, timeout: number, anyExit = false): Promise<string | null> {
  return new Promise((ok) => {
    execFile(cmd, args, { cwd, timeout, env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' } }, (err, out) =>
      ok(err && !(anyExit && out?.trim()) ? null : out.trim())
    )
  })
}

export async function currentBranch(dir: string): Promise<string | null> {
  return (await run('git', ['symbolic-ref', '--short', '-q', 'HEAD'], dir, 3000)) || null
}

/** Branches that are the trunk, not work: no pull request lookup for them. */
export const TRUNK = new Set(['main', 'master', 'develop', 'trunk'])

type Rollup = { __typename?: string; name?: string; context?: string; status?: string; conclusion?: string; state?: string }[]

/** GitHub returns either a CheckRun (status and conclusion) or a StatusContext (state). */
function checkState(check: Rollup[number]): CiState['state'] {
  if (check.__typename === 'StatusContext' || (check.state && !check.status)) {
    const state = (check.state ?? '').toUpperCase()
    if (state === 'SUCCESS') return 'passed'
    if (state === 'FAILURE' || state === 'ERROR') return 'failed'
    return 'pending'
  }
  const status = (check.status ?? '').toUpperCase()
  if (status === 'WAITING') return 'passed'
  if (status && status !== 'COMPLETED') return 'pending'
  const conclusion = (check.conclusion ?? '').toUpperCase()
  if (['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'CANCELLED'].includes(conclusion)) return 'failed'
  if (['ACTION_REQUIRED', 'SUCCESS', 'SKIPPED', 'NEUTRAL', 'STALE'].includes(conclusion)) return 'passed'
  return status === 'COMPLETED' ? 'passed' : 'pending'
}

/** Pending checks take precedence over failures. Skipped checks and manual approvals count as passed. */
export function ciOf(rollup: Rollup | undefined): CiState | null {
  if (!rollup?.length) return null
  const all = rollup.map((c) => ({ name: c.name ?? c.context ?? '', state: checkState(c) }))
  if (all.some((c) => c.state === 'pending')) return { state: 'pending', failing: [] }
  const bad = all.filter((c) => c.state === 'failed')
  return bad.length ? { state: 'failed', failing: [...new Set(bad.map((c) => c.name).filter(Boolean))].sort() } : { state: 'passed', failing: [] }
}

/** gh's answer as LARP keeps it. */
export function toPullRequest(j: { number?: number; url?: string; state?: string; isDraft?: boolean; statusCheckRollup?: Rollup; title?: string; createdAt?: string; mergedAt?: string | null }): PullRequest | null {
  if (typeof j.number !== 'number' || typeof j.url !== 'string') return null
  const st = (j.state ?? '').toUpperCase()
  const state = st === 'MERGED' ? 'merged' : st === 'CLOSED' ? 'closed' : j.isDraft ? 'draft' : 'open'
  const ci = 'statusCheckRollup' in j ? ciOf(j.statusCheckRollup) : undefined
  const when = {
    ...(typeof j.title === 'string' ? { title: j.title } : {}),
    ...(typeof j.createdAt === 'string' ? { createdAt: j.createdAt } : {}),
    ...(typeof j.mergedAt === 'string' && !j.mergedAt.startsWith('0001') ? { mergedAt: j.mergedAt } : {})
  }
  return { number: j.number, url: j.url, state, ...(ci ? { ci } : {}), ...when }
}

/** The branch's PR and its checks in one gh call for the sidebar and review queue. */
export async function pullRequest(dir: string, branch: string): Promise<PullRequest | null> {
  if (TRUNK.has(branch)) return null
  const out = await run('gh', ['pr', 'view', branch, '--json', 'number,url,state,isDraft,statusCheckRollup,title,createdAt,mergedAt'], dir, 10_000)
  if (!out) return null
  try {
    return toPullRequest(JSON.parse(out))
  } catch {
    return null
  }
}

/** The repository a folder belongs to: its git common dir, the same for every worktree of one repo. */
export async function commonDir(dir: string): Promise<string | null> {
  const out = await run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], dir, 3000)
  return out ? gitPath(out) : null
}

/**
 * The main checkout of the repo a folder is in: the folder that holds its git common dir, so every worktree of one
 * repo gives the same answer. Null outside git, and for a bare repo.
 */
export async function mainCheckout(dir: string): Promise<string | null> {
  const c = await commonDir(dir)
  return c && basename(c) === '.git' ? dirname(c) : null
}

/** What LARP observes of a helper's work, as facts its lead checks a report against. */

type Check = { name?: string; state?: string; bucket?: string }

/** gh's checks as counts. `bucket` is gh's own grouping (pass, fail, pending, skipping, cancel). */
export function summarizeChecks(list: Check[]): HelperFacts['checks'] {
  const out = { passed: 0, failed: 0, pending: 0, failing: [] as string[] }
  for (const c of list) {
    const b = (c.bucket ?? c.state ?? '').toLowerCase()
    if (b === 'pass' || b === 'success') out.passed++
    else if (b === 'fail' || b === 'failure' || b === 'error' || b === 'cancel' || b === 'cancelled') {
      out.failed++
      if (c.name) out.failing.push(c.name)
    } else if (b === 'pending' || b === 'queued' || b === 'in_progress') out.pending++
  }
  return out
}

export async function helperFacts(dir: string, pr: PullRequest | null): Promise<HelperFacts> {
  const branch = await currentBranch(dir)
  const lastCommit = await run('git', ['log', '-1', '--format=%h %s'], dir, 3000)
  const trunk = (await run('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], dir, 3000)) ?? 'origin/main'
  const counts = await run('git', ['rev-list', '--left-right', '--count', `${trunk}...HEAD`], dir, 5000)
  const [behind, ahead] = counts ? counts.split(/\s+/).map(Number) : [null, null]
  const status = await run('git', ['status', '--porcelain'], dir, 5000)
  let checks: HelperFacts['checks'] = null
  let mergeable: string | null = null
  if (pr) {
    const c = await run('gh', ['pr', 'checks', String(pr.number), '--json', 'name,state,bucket'], dir, 15_000, true)
    try {
      checks = c ? summarizeChecks(JSON.parse(c) as Check[]) : null
    } catch {
      checks = null
    }
    const m = await run('gh', ['pr', 'view', String(pr.number), '--json', 'mergeable,mergeStateStatus'], dir, 10_000)
    try {
      const j = m ? (JSON.parse(m) as { mergeable?: string; mergeStateStatus?: string }) : null
      mergeable = j ? [j.mergeable, j.mergeStateStatus].filter(Boolean).join(' · ') : null
    } catch {
      mergeable = null
    }
  }
  return {
    branch,
    lastCommit: lastCommit || null,
    behind: Number.isFinite(behind) ? behind : null,
    ahead: Number.isFinite(ahead) ? ahead : null,
    uncommitted: status == null ? null : status ? status.split('\n').length : 0,
    pr,
    checks,
    mergeable
  }
}
