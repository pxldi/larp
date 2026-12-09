// The Forge panel's model: a session's repository on GitHub or GitLab, its pull or merge request, and the
// pipelines of its branch. Main fetches (src/main/forge/), the renderer shows (components/side/Forge.tsx).
// Everything here is pure, so node --test loads it.

export type ForgeKind = 'github' | 'gitlab'

/** A pipeline's or job's state, the same words for both forges. */
export type RunStatus = 'running' | 'pending' | 'passed' | 'failed' | 'canceled' | 'skipped' | 'manual'

/** The dot on a session's tab and board card: the newest commit's pipelines in one word. */
export type DotStatus = 'running' | 'failed' | 'passed'

export interface ForgeStep {
  number: number
  name: string
  status: RunStatus
}

export interface ForgeJob {
  id: number
  name: string
  /** GitLab's stage; GitHub has none, so its jobs share one unnamed stage. */
  stage: string
  status: RunStatus
  startedAt: string | null
  finishedAt: string | null
  url: string
  /** A failure that does not fail the pipeline (GitLab allow_failure, GitHub continue-on-error is not reported). */
  allowFailure?: boolean
  /** GitHub's steps: shown while a job runs, as GitHub serves its log only once the job is done. */
  steps?: ForgeStep[]
}

export interface ForgePipeline {
  id: number
  /** What the forge numbers it by for people: the run number or the pipeline's iid. */
  number: number | null
  /** The workflow's name (GitHub) or where it came from (GitLab: push, merge_request_event …). */
  title: string
  status: RunStatus
  sha: string
  url: string
  createdAt: string
  startedAt: string | null
  /** Set once it is done. */
  finishedAt: string | null
}

export interface ForgeReviewer {
  name: string
  state: 'approved' | 'changes' | 'commented' | 'requested'
}

export interface ForgeChange {
  number: number
  title: string
  url: string
  state: 'draft' | 'open' | 'merged' | 'closed'
  /** yes, conflict, checking (the forge has not decided yet) or blocked (mergeable but something holds it). */
  mergeable: 'yes' | 'conflict' | 'checking' | 'blocked' | null
  /** What holds it, in the forge's words made readable: "behind the base branch", "approvals missing". */
  mergeNote: string | null
  checks: { passed: number; failed: number; pending: number; total: number }
  reviewers: ForgeReviewer[]
  approvals: { given: number; required: number | null }
  base: string
  author: string | null
}

/** What the forge lets a person do here. GitHub cancels whole runs only. */
export interface ForgeCan {
  retryPipeline: boolean
  cancelPipeline: boolean
  retryJob: boolean
  cancelJob: boolean
}

export type ForgeProblem =
  /** Not a git repository, or an hg one. */
  | 'no-repo'
  /** git, but no remote. */
  | 'no-remote'
  /** A remote on a host that is neither GitHub nor the configured GitLab. */
  | 'no-forge'
  | 'no-branch'
  /** The gh CLI is not installed. */
  | 'no-gh'
  /** gh is not logged in to this host. */
  | 'logged-out'
  /** A GitLab host without a token in Settings. */
  | 'no-token'
  | 'error'

export interface ForgeWhere {
  kind: ForgeKind
  host: string
  /** owner/repo, or group/subgroup/project. */
  project: string
  /** The project's page. */
  web: string
}

export interface ForgeView {
  where: ForgeWhere | null
  branch: string | null
  problem: ForgeProblem | null
  /** One line that says what to do about the problem. */
  hint: string | null
  change: ForgeChange | null
  pipelines: ForgePipeline[]
  can: ForgeCan
  /** When to ask again, from what runs and what the rate limit leaves. */
  nextMs: number
  /** The rate limit as last seen. */
  rate: Rate | null
}

export interface ForgeLog {
  /** The log as the forge sends it, ANSI included, cut to the last LOG_MAX bytes. */
  text: string
  /** Bytes cut from the front. */
  cut: number
  /** No log yet, and why (GitHub serves a job's log only once it is done). */
  pending: string | null
  done: boolean
}

/** An open PR or MR of the person's, or one that asks for their review (the Forge page). */
export interface ForgeItem {
  kind: ForgeKind
  host: string
  project: string
  number: number
  title: string
  url: string
  state: 'draft' | 'open'
  author: string | null
  updatedAt: string
}

export interface ForgeInbox {
  mine: ForgeItem[]
  review: ForgeItem[]
  /** One line per forge that could not be asked, and why. */
  notes: string[]
}

export interface GitlabInfo {
  url: string | null
  user: string | null
  /** keyring: encrypted on disk. memory: no keyring, kept until wusel quits. null: no token. */
  stored: 'keyring' | 'memory' | null
}

export interface GitlabTest {
  ok: boolean
  user: string | null
  scopes: string[] | null
  message: string
}

export interface ForgeApi {
  /** `fresh`: look at the remote, the login and the token again (the Refresh button). */
  view(session: string, fresh?: boolean): Promise<ForgeView>
  jobs(session: string, pipeline: number): Promise<ForgeJob[]>
  log(session: string, job: number): Promise<ForgeLog>
  act(session: string, what: 'retry' | 'cancel', target: 'pipeline' | 'job', id: number): Promise<void>
  dots(sessions: string[]): Promise<Record<string, DotStatus>>
  inbox(): Promise<ForgeInbox>
  gitlab(): Promise<GitlabInfo>
  setGitlab(url: string, token: string): Promise<GitlabInfo>
  removeGitlab(): Promise<GitlabInfo>
  testGitlab(url: string, token: string | null): Promise<GitlabTest>
}

/** The log bytes main sends at most; the start of a longer log is cut. */
export const LOG_MAX = 4_000_000

// ---- Remotes

/** A remote's host and project path, or null for something that is not a hosted repository. */
export function parseRemote(url: string): { host: string; path: string; scheme: 'https' | 'http' | 'ssh' } | null {
  const u = url.trim()
  if (!u) return null
  let host: string
  let path: string
  let scheme: 'https' | 'http' | 'ssh'
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/.exec(u)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) {
    let parsed: URL
    try {
      parsed = new URL(u)
    } catch {
      return null
    }
    const proto = parsed.protocol.replace(/:$/, '').toLowerCase()
    if (proto === 'https' || proto === 'http') scheme = proto
    else if (proto === 'ssh' || proto === 'git+ssh' || proto === 'ssh+git' || proto === 'git') scheme = 'ssh'
    else return null
    // An https remote keeps a non-default port in its host, as the web address does; ssh's port is not the web's.
    host = (scheme === 'ssh' ? parsed.hostname : parsed.host).toLowerCase()
    path = decodeURIComponent(parsed.pathname)
  } else if (scp) {
    scheme = 'ssh'
    host = scp[1].toLowerCase()
    path = scp[2]
  } else return null
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '').replace(/^~/, '')
  if (!host || !path.includes('/') || path.split('/').some((p) => !p || p === '.' || p === '..')) return null
  return { host, path, scheme }
}

/** A GitLab instance as Settings has it: its address, maybe below a path (https://example.com/gitlab). */
export function gitlabBase(url: string): { host: string; prefix: string; origin: string } | null {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  return { host: u.host.toLowerCase(), prefix: u.pathname.replace(/\/+$/, ''), origin: `${u.protocol}//${u.host}` }
}

/**
 * Which forge a remote is on. GitHub: github.com, or a host gh is logged in to (GitHub Enterprise). GitLab: the
 * host set in Settings (an ssh remote matches on the host name alone), or any host named gitlab.*, which then
 * asks for a token. Null for anything else.
 */
export function forgeOf(remote: string, opts: { gitlab: string | null; ghHosts: string[] }): (ForgeWhere & { known: boolean }) | null {
  const r = parseRemote(remote)
  if (!r) return null
  const gl = opts.gitlab ? gitlabBase(opts.gitlab) : null
  const bare = (h: string): string => h.replace(/:\d+$/, '')
  if (gl && bare(gl.host) === bare(r.host)) {
    let path = r.path
    const pre = gl.prefix.replace(/^\//, '')
    if (r.scheme !== 'ssh' && pre && path.startsWith(`${pre}/`)) path = path.slice(pre.length + 1)
    return { kind: 'gitlab', host: gl.host, project: path, web: `${gl.origin}${gl.prefix}/${path}`, known: true }
  }
  const gh = opts.ghHosts.map((h) => h.toLowerCase())
  if (r.host === 'github.com' || gh.includes(r.host) || gh.includes(bare(r.host))) {
    const host = gh.includes(r.host) ? r.host : bare(r.host)
    const [owner, repo, ...rest] = r.path.split('/')
    if (rest.length) return null
    return { kind: 'github', host, project: `${owner}/${repo}`, web: `https://${host}/${owner}/${repo}`, known: true }
  }
  if (/(^|\.)gitlab\./.test(bare(r.host)) || bare(r.host) === 'gitlab.com')
    return { kind: 'gitlab', host: bare(r.host), project: r.path, web: `https://${bare(r.host)}/${r.path}`, known: false }
  if (/(^|\.)github\./.test(bare(r.host)))
    return { kind: 'github', host: bare(r.host), project: r.path, web: `https://${bare(r.host)}/${r.path}`, known: false }
  return null
}

/** The remote to follow: the branch's upstream remote, else origin, else the first one. */
export function pickRemote(remotes: { name: string; url: string }[], upstream: string | null): { name: string; url: string } | null {
  return remotes.find((r) => r.name === upstream) ?? remotes.find((r) => r.name === 'origin') ?? remotes[0] ?? null
}

/** `git remote -v` as name and fetch URL. */
export function parseRemotes(out: string): { name: string; url: string }[] {
  const seen = new Map<string, string>()
  for (const line of out.split('\n')) {
    const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim())
    if (m && (m[3] === 'fetch' || !seen.has(m[1]))) seen.set(m[1], m[2])
  }
  return [...seen].map(([name, url]) => ({ name, url }))
}

/** A branch name that is safe to put after a CLI's flags and in a query. */
export const branchOk = (b: string | null | undefined): b is string => !!b && !b.startsWith('-') && !/[\0\s~^:?*[\\]/.test(b) && b.length < 256

// ---- Status

/** A GitHub run's or job's status and conclusion as one RunStatus. */
export function githubStatus(status: string | null | undefined, conclusion: string | null | undefined): RunStatus {
  const s = (status ?? '').toLowerCase()
  if (s === 'in_progress') return 'running'
  if (s && s !== 'completed') return s === 'waiting' ? 'manual' : 'pending'
  switch ((conclusion ?? '').toLowerCase()) {
    case 'success':
      return 'passed'
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failed'
    case 'cancelled':
      return 'canceled'
    case 'action_required':
      return 'manual'
    case 'skipped':
    case 'neutral':
    case 'stale':
      return 'skipped'
    default:
      return s === 'completed' ? 'skipped' : 'pending'
  }
}

/** A GitLab pipeline's or job's status as a RunStatus. */
export function gitlabStatus(status: string | null | undefined): RunStatus {
  switch ((status ?? '').toLowerCase()) {
    case 'running':
    case 'canceling':
      return 'running'
    case 'success':
      return 'passed'
    case 'failed':
      return 'failed'
    case 'canceled':
      return 'canceled'
    case 'skipped':
      return 'skipped'
    case 'manual':
      return 'manual'
    default:
      // created, waiting_for_resource, preparing, pending, scheduled
      return 'pending'
  }
}

/** One check of GitHub's statusCheckRollup: a CheckRun (status, conclusion) or a StatusContext (state). */
export function checkStatus(c: { __typename?: string; status?: string; conclusion?: string; state?: string }): RunStatus {
  if (c.__typename === 'StatusContext' || (c.state && !c.status)) {
    const st = (c.state ?? '').toUpperCase()
    return st === 'SUCCESS' ? 'passed' : st === 'FAILURE' || st === 'ERROR' ? 'failed' : 'pending'
  }
  return githubStatus(c.status, c.conclusion)
}

export function countChecks(list: RunStatus[]): ForgeChange['checks'] {
  const out = { passed: 0, failed: 0, pending: 0, total: list.length }
  for (const s of list) {
    if (s === 'passed' || s === 'skipped') out.passed++
    else if (s === 'failed' || s === 'canceled') out.failed++
    else out.pending++
  }
  return out
}

export const isLive = (s: RunStatus): boolean => s === 'running' || s === 'pending'

/**
 * The dot for a branch: the pipelines of its newest commit together (GitHub runs one per workflow). Anything
 * still going is running; else any failure is failed; else passed. Null without a pipeline, or when the newest
 * ones were only skipped, canceled or wait for a person.
 */
export function dotOf(pipelines: ForgePipeline[]): DotStatus | null {
  const head = pipelines[0]
  if (!head) return null
  const same = pipelines.filter((p) => p.sha === head.sha)
  if (same.some((p) => isLive(p.status))) return 'running'
  if (same.some((p) => p.status === 'failed')) return 'failed'
  if (same.some((p) => p.status === 'passed')) return 'passed'
  return null
}

// ---- Polling

export interface Rate {
  remaining: number
  /** Epoch seconds when the limit resets. */
  reset: number
}

/** How often the panel asks while something runs, and while nothing does. */
export const POLL_LIVE_MS = 10_000
export const POLL_IDLE_MS = 60_000
/** Below this many calls left, wait for the reset. */
export const RATE_FLOOR = 100

/**
 * When to ask again. Faster while a pipeline runs, slower when nothing does; when the rate limit runs low, not
 * before it resets (at most 15 minutes); after an error, a minute.
 */
export function pollDelay(o: { live: boolean; rate: Rate | null; now: number; error?: boolean }): number {
  if (o.rate && o.rate.remaining < RATE_FLOOR) {
    const wait = o.rate.reset * 1000 - o.now
    if (wait > 0) return Math.min(15 * 60_000, Math.max(POLL_IDLE_MS, wait + 1000))
  }
  if (o.error) return POLL_IDLE_MS
  return o.live ? POLL_LIVE_MS : POLL_IDLE_MS
}

/** Rate-limit headers of either forge (GitHub X-RateLimit-*, GitLab RateLimit-*), or null. */
export function rateOf(headers: Record<string, string>, now: number): Rate | null {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  const remaining = Number(h['x-ratelimit-remaining'] ?? h['ratelimit-remaining'])
  let reset = Number(h['x-ratelimit-reset'] ?? h['ratelimit-reset'])
  const retry = Number(h['retry-after'])
  if (Number.isFinite(retry) && retry > 0) return { remaining: 0, reset: Math.ceil(now / 1000) + retry }
  if (!Number.isFinite(remaining)) return null
  if (!Number.isFinite(reset)) reset = Math.ceil(now / 1000) + 60
  return { remaining, reset }
}

/** How long it took or has run so far, as people read it: 45s, 3m 05s, 1h 12m. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** The one-line hint for each problem. */
export function hintOf(p: ForgeProblem, o: { host?: string; branch?: string | null } = {}): string {
  switch (p) {
    case 'no-repo':
      return 'This session’s folder is not a git repository, so it has no pull request or pipelines.'
    case 'no-remote':
      return 'The repository has no remote. Push it to GitHub or GitLab to see its pipelines here.'
    case 'no-forge':
      return `${o.host ?? 'The remote’s host'} is neither GitHub nor the GitLab set in Settings → Forge.`
    case 'no-branch':
      return 'The session is not on a branch (detached HEAD).'
    case 'no-gh':
      return 'Install the GitHub CLI (gh) and run gh auth login to see GitHub here.'
    case 'logged-out':
      return `gh is not logged in to ${o.host ?? 'GitHub'}. Run gh auth login${o.host && o.host !== 'github.com' ? ` --hostname ${o.host}` : ''} in a terminal.`
    case 'no-token':
      return `Add a GitLab token for ${o.host ?? 'this host'} in Settings → Forge.`
    case 'error':
      return 'The forge did not answer. wusel tries again in a minute.'
  }
}
