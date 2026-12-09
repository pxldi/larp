// GitHub through the gh CLI, with the person's own gh login. wusel never reads gh's token: every call is a gh
// command, and gh adds the token itself. No electron import, so node --test runs it against a fake gh.
import {
  checkStatus,
  countChecks,
  type ForgeChange,
  type ForgeItem,
  type ForgeJob,
  type ForgePipeline,
  type ForgeReviewer,
  type ForgeWhere,
  githubStatus,
  type Rate,
  rateOf
} from '../../../shared/forge.mts'

export interface GhResult {
  code: number
  out: string
  err: string
  /** gh is not installed. */
  missing?: boolean
}

export type Gh = (args: string[]) => Promise<GhResult>

export class GhError extends Error {
  status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

const enc = encodeURIComponent

/** `-R` for gh's own commands: OWNER/REPO, or HOST/OWNER/REPO off github.com. */
const repoArg = (w: ForgeWhere): string => (w.host === 'github.com' ? w.project : `${w.host}/${w.project}`)
const hostArgs = (w: ForgeWhere): string[] => (w.host === 'github.com' ? [] : ['--hostname', w.host])

/** `gh api -i`: the status line and headers, a blank line, the body. */
export function splitHttp(out: string): { status: number | null; headers: Record<string, string>; body: string } {
  const m = /\r?\n\r?\n/.exec(out)
  if (!/^HTTP\/[\d.]+ \d{3}/.test(out) || !m) return { status: null, headers: {}, body: out }
  const head = out.slice(0, m.index).split(/\r?\n/)
  const status = Number(/^HTTP\/[\d.]+ (\d{3})/.exec(head[0])?.[1] ?? NaN)
  const headers: Record<string, string> = {}
  for (const l of head.slice(1)) {
    const i = l.indexOf(':')
    if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim()
  }
  return { status, headers, body: out.slice(m.index + m[0].length) }
}

type Run = {
  id: number
  run_number?: number
  name?: string
  display_title?: string
  status?: string
  conclusion?: string | null
  head_sha?: string
  html_url?: string
  created_at?: string
  run_started_at?: string
  updated_at?: string
}

export function toPipeline(r: Run): ForgePipeline {
  const status = githubStatus(r.status, r.conclusion)
  const done = r.status === 'completed'
  return {
    id: r.id,
    number: r.run_number ?? null,
    title: r.name ?? r.display_title ?? 'workflow',
    status,
    sha: r.head_sha ?? '',
    url: r.html_url ?? '',
    createdAt: r.created_at ?? '',
    startedAt: r.run_started_at ?? r.created_at ?? null,
    finishedAt: done ? (r.updated_at ?? null) : null
  }
}

type Job = {
  id: number
  name?: string
  status?: string
  conclusion?: string | null
  started_at?: string | null
  completed_at?: string | null
  html_url?: string
  steps?: { name?: string; status?: string; conclusion?: string | null; number?: number }[]
}

export function toJob(j: Job): ForgeJob {
  return {
    id: j.id,
    name: j.name ?? `job ${j.id}`,
    stage: '',
    status: githubStatus(j.status, j.conclusion),
    startedAt: j.started_at ?? null,
    finishedAt: j.status === 'completed' ? (j.completed_at ?? null) : null,
    url: j.html_url ?? '',
    steps: (j.steps ?? []).map((s, i) => ({ number: s.number ?? i + 1, name: s.name ?? '', status: githubStatus(s.status, s.conclusion) }))
  }
}

type Pr = {
  number?: number
  title?: string
  url?: string
  state?: string
  isDraft?: boolean
  mergeable?: string
  mergeStateStatus?: string
  reviewDecision?: string
  baseRefName?: string
  author?: { login?: string } | null
  reviewRequests?: { login?: string; name?: string; slug?: string }[]
  latestReviews?: { author?: { login?: string } | null; state?: string }[]
  statusCheckRollup?: { __typename?: string; status?: string; conclusion?: string; state?: string }[]
}

const MERGE_NOTE: Record<string, string> = {
  BEHIND: 'behind the base branch',
  BLOCKED: 'blocked by a rule: reviews or checks missing',
  UNSTABLE: 'mergeable, with failing checks',
  DRAFT: 'a draft',
  HAS_HOOKS: 'mergeable, with hooks'
}

export function toChange(p: Pr): ForgeChange | null {
  if (typeof p.number !== 'number' || typeof p.url !== 'string') return null
  const st = (p.state ?? '').toUpperCase()
  const state = st === 'MERGED' ? 'merged' : st === 'CLOSED' ? 'closed' : p.isDraft ? 'draft' : 'open'
  const live = state === 'open' || state === 'draft'
  const m = (p.mergeable ?? '').toUpperCase()
  const ms = (p.mergeStateStatus ?? '').toUpperCase()
  const mergeable: ForgeChange['mergeable'] = !live
    ? null
    : m === 'CONFLICTING' || ms === 'DIRTY'
      ? 'conflict'
      : m === 'UNKNOWN' || ms === 'UNKNOWN' || !m
        ? 'checking'
        : ms === 'BLOCKED' || ms === 'BEHIND'
          ? 'blocked'
          : 'yes'
  const reviewers: ForgeReviewer[] = []
  for (const r of p.latestReviews ?? []) {
    const name = r.author?.login
    if (!name) continue
    const s = (r.state ?? '').toUpperCase()
    reviewers.push({ name, state: s === 'APPROVED' ? 'approved' : s === 'CHANGES_REQUESTED' ? 'changes' : 'commented' })
  }
  for (const r of p.reviewRequests ?? []) {
    const name = r.login ?? r.slug ?? r.name
    if (name && !reviewers.some((x) => x.name === name)) reviewers.push({ name, state: 'requested' })
  }
  return {
    number: p.number,
    title: p.title ?? '',
    url: p.url,
    state,
    mergeable,
    mergeNote: live ? (MERGE_NOTE[ms] ?? null) : null,
    checks: countChecks((p.statusCheckRollup ?? []).map(checkStatus)),
    reviewers,
    approvals: { given: reviewers.filter((r) => r.state === 'approved').length, required: null },
    base: p.baseRefName ?? '',
    author: p.author?.login ?? null
  }
}

const PR_FIELDS = 'number,title,url,state,isDraft,mergeable,mergeStateStatus,reviewDecision,baseRefName,author,reviewRequests,latestReviews,statusCheckRollup'

export class GitHub {
  rate: Rate | null = null
  private gh: Gh
  private now: () => number

  constructor(gh: Gh, now: () => number = Date.now) {
    this.gh = gh
    this.now = now
  }

  private async api(w: ForgeWhere, path: string, opts: { method?: string; raw?: boolean } = {}): Promise<string> {
    const args = ['api', ...hostArgs(w), '-i']
    if (opts.method) args.push('--method', opts.method)
    if (opts.raw) args.push('--allow-escape-sequences')
    args.push(path)
    const r = await this.gh(args)
    if (r.missing) throw new GhError('gh is not installed')
    const http = splitHttp(r.out)
    const rate = rateOf(http.headers, this.now())
    if (rate) this.rate = rate
    if (r.code !== 0 || (http.status != null && http.status >= 400)) {
      let msg = r.err.trim().split('\n').pop() || `gh api ${path} failed`
      try {
        msg = (JSON.parse(http.body) as { message?: string }).message ?? msg
      } catch {
        /* not JSON */
      }
      throw new GhError(msg, http.status)
    }
    return http.body
  }

  /** The hosts gh is logged in to, from `gh auth status --json hosts` (no token in it without --show-token). */
  async hosts(): Promise<{ missing: boolean; hosts: string[] }> {
    const r = await this.gh(['auth', 'status', '--json', 'hosts'])
    if (r.missing) return { missing: true, hosts: [] }
    try {
      const j = JSON.parse(r.out) as { hosts?: Record<string, { state?: string }[]> }
      return { missing: false, hosts: Object.entries(j.hosts ?? {}).filter(([, l]) => l.some((a) => a.state === 'success')).map(([h]) => h) }
    } catch {
      return { missing: false, hosts: [] }
    }
  }

  /** The branch's pull request: the open one, else the newest; null when there is none. */
  async change(w: ForgeWhere, branch: string): Promise<ForgeChange | null> {
    const r = await this.gh(['pr', 'view', branch, '-R', repoArg(w), '--json', PR_FIELDS])
    if (r.missing) throw new GhError('gh is not installed')
    if (r.code !== 0) {
      if (/no pull requests? found/i.test(r.err)) return null
      throw new GhError(r.err.trim().split('\n').pop() || 'gh pr view failed')
    }
    return toChange(JSON.parse(r.out) as Pr)
  }

  async pipelines(w: ForgeWhere, branch: string, n = 10): Promise<ForgePipeline[]> {
    const body = await this.api(w, `repos/${w.project}/actions/runs?branch=${enc(branch)}&per_page=${n}`)
    const runs = (JSON.parse(body) as { workflow_runs?: Run[] }).workflow_runs ?? []
    return runs.map(toPipeline).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
  }

  async jobs(w: ForgeWhere, run: number): Promise<ForgeJob[]> {
    const body = await this.api(w, `repos/${w.project}/actions/runs/${run}/jobs?per_page=100`)
    return ((JSON.parse(body) as { jobs?: Job[] }).jobs ?? []).map(toJob)
  }

  /** A job's log. GitHub serves it only once the job is done; before that `pending` says so. */
  async log(w: ForgeWhere, job: number): Promise<{ text: string; done: boolean; pending: string | null }> {
    const j = toJob(JSON.parse(await this.api(w, `repos/${w.project}/actions/jobs/${job}`)) as Job)
    const done = j.finishedAt != null || j.status === 'passed' || j.status === 'failed' || j.status === 'canceled' || j.status === 'skipped'
    if (!done) return { text: '', done, pending: 'GitHub shows a job’s log once the job is done. Its steps are below.' }
    try {
      return { text: await this.api(w, `repos/${w.project}/actions/jobs/${job}/logs`, { raw: true }), done, pending: null }
    } catch (e) {
      if (e instanceof GhError && (e.status === 404 || e.status === 410)) return { text: '', done, pending: 'GitHub has no log for this job (expired or never written).' }
      throw e
    }
  }

  async act(w: ForgeWhere, what: 'retry' | 'cancel', target: 'pipeline' | 'job', id: number, failedOnly = false): Promise<void> {
    if (target === 'job' && what === 'cancel') throw new GhError('GitHub cancels whole runs only.')
    const path =
      target === 'job'
        ? `repos/${w.project}/actions/jobs/${id}/rerun`
        : what === 'cancel'
          ? `repos/${w.project}/actions/runs/${id}/cancel`
          : `repos/${w.project}/actions/runs/${id}/${failedOnly ? 'rerun-failed-jobs' : 'rerun'}`
    await this.api(w, path, { method: 'POST' })
  }

  /** Open pull requests by the person, and those that ask for their review, on github.com (gh search has no host flag). */
  async inbox(host = 'github.com'): Promise<{ mine: ForgeItem[]; review: ForgeItem[] }> {
    const fields = 'number,title,url,repository,isDraft,author,updatedAt'
    const search = async (flag: string): Promise<ForgeItem[]> => {
      const args = ['search', 'prs', flag, '--state', 'open', '--limit', '50', '--json', fields]
      const r = await this.gh(args)
      if (r.missing) throw new GhError('gh is not installed')
      if (r.code !== 0) throw new GhError(r.err.trim().split('\n').pop() || 'gh search prs failed')
      type Hit = { number: number; title: string; url: string; repository?: { nameWithOwner?: string }; isDraft?: boolean; author?: { login?: string }; updatedAt?: string }
      return (JSON.parse(r.out) as Hit[]).map((h) => ({
        kind: 'github',
        host,
        project: h.repository?.nameWithOwner ?? '',
        number: h.number,
        title: h.title,
        url: h.url,
        state: h.isDraft ? 'draft' : 'open',
        author: h.author?.login ?? null,
        updatedAt: h.updatedAt ?? ''
      }))
    }
    const [mine, review] = await Promise.all([search('--author=@me'), search('--review-requested=@me')])
    return { mine, review }
  }
}
