// GitLab through its REST API v4 with a personal access token (read_api to look, api to retry and cancel). The
// token goes in a header to the configured host only; redirects are not followed, so it never reaches another.
// No electron import: node --test runs it against a fake server.
import {
  countChecks,
  type ForgeChange,
  type ForgeItem,
  type ForgeJob,
  type ForgePipeline,
  type ForgeReviewer,
  type ForgeWhere,
  gitlabBase,
  gitlabStatus,
  type GitlabTest,
  LOG_MAX,
  type Rate,
  rateOf
} from '../../../shared/forge.mts'

export type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; redirect: 'error'; signal?: AbortSignal }) => Promise<Response>

export class GitlabError extends Error {
  status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

/** Only https, or http to this machine (a local test server). */
export function apiBase(url: string): string {
  const b = gitlabBase(url)
  if (!b) throw new GitlabError('Not a valid address. Use https://gitlab.example.com.')
  const loop = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?$/.test(b.host)
  if (b.origin.startsWith('http:') && !loop) throw new GitlabError('Use https: the token must not travel unencrypted.')
  return `${b.origin}${b.prefix}/api/v4`
}

type Pipe = { id: number; iid?: number; status?: string; source?: string; ref?: string; sha?: string; web_url?: string; created_at?: string; started_at?: string | null; updated_at?: string; finished_at?: string | null }

export function toPipeline(p: Pipe): ForgePipeline {
  const status = gitlabStatus(p.status)
  const done = status !== 'running' && status !== 'pending'
  return {
    id: p.id,
    number: p.iid ?? null,
    title: p.ref?.startsWith('refs/merge-requests/') ? 'merge request' : (p.source ?? 'pipeline').replace(/_/g, ' '),
    status,
    sha: p.sha ?? '',
    url: p.web_url ?? '',
    createdAt: p.created_at ?? '',
    startedAt: p.started_at ?? p.created_at ?? null,
    finishedAt: done ? (p.finished_at ?? p.updated_at ?? null) : null
  }
}

type Job = { id: number; name?: string; stage?: string; status?: string; started_at?: string | null; finished_at?: string | null; web_url?: string; allow_failure?: boolean }

export function toJob(j: Job): ForgeJob {
  return {
    id: j.id,
    name: j.name ?? `job ${j.id}`,
    stage: j.stage ?? '',
    status: gitlabStatus(j.status),
    startedAt: j.started_at ?? null,
    finishedAt: j.finished_at ?? null,
    url: j.web_url ?? '',
    ...(j.allow_failure ? { allowFailure: true } : {})
  }
}

type Mr = {
  iid: number
  title?: string
  web_url?: string
  state?: string
  draft?: boolean
  work_in_progress?: boolean
  detailed_merge_status?: string
  has_conflicts?: boolean
  target_branch?: string
  author?: { username?: string }
  reviewers?: { username?: string }[]
  head_pipeline?: { id: number } | null
}

const MERGE_NOTE: Record<string, string> = {
  not_approved: 'approvals missing',
  ci_must_pass: 'the pipeline must pass first',
  ci_still_running: 'the pipeline still runs',
  discussions_not_resolved: 'open threads',
  draft_status: 'a draft',
  need_rebase: 'behind the target branch: rebase',
  blocked_status: 'blocked by another merge request',
  not_open: 'not open',
  requested_changes: 'changes requested',
  jira_association_missing: 'no Jira issue linked',
  merge_request_blocked: 'blocked by another merge request',
  external_status_checks: 'external checks missing'
}

export function toChange(mr: Mr, approvals: { approved_by?: { user?: { username?: string } }[]; approvals_required?: number } | null, jobs: ForgeJob[]): ForgeChange {
  const st = (mr.state ?? '').toLowerCase()
  const state = st === 'merged' ? 'merged' : st === 'closed' || st === 'locked' ? 'closed' : mr.draft || mr.work_in_progress ? 'draft' : 'open'
  const live = state === 'open' || state === 'draft'
  const d = (mr.detailed_merge_status ?? '').toLowerCase()
  const mergeable: ForgeChange['mergeable'] = !live
    ? null
    : mr.has_conflicts || d === 'conflict' || d === 'broken_status'
      ? 'conflict'
      : d === 'checking' || d === 'unchecked' || d === 'preparing' || d === 'approvals_syncing' || !d
        ? 'checking'
        : d === 'mergeable'
          ? 'yes'
          : 'blocked'
  const approvedBy = (approvals?.approved_by ?? []).map((a) => a.user?.username).filter((x): x is string => !!x)
  const reviewers: ForgeReviewer[] = approvedBy.map((name) => ({ name, state: 'approved' }))
  for (const r of mr.reviewers ?? []) if (r.username && !approvedBy.includes(r.username)) reviewers.push({ name: r.username, state: 'requested' })
  return {
    number: mr.iid,
    title: mr.title ?? '',
    url: mr.web_url ?? '',
    state,
    mergeable,
    mergeNote: live && mergeable === 'blocked' ? (MERGE_NOTE[d] ?? d.replace(/_/g, ' ')) : null,
    checks: countChecks(jobs.filter((j) => !(j.allowFailure && j.status === 'failed')).map((j) => j.status)),
    reviewers,
    approvals: { given: approvedBy.length, required: approvals?.approvals_required ?? null },
    base: mr.target_branch ?? '',
    author: mr.author?.username ?? null
  }
}

/** GitLab's trace markers go; the rest is what a terminal would show (see shared/forge-log.mts). */
export class GitLab {
  rate: Rate | null = null
  private fetch: Fetch
  private base: string
  private token: string
  private now: () => number

  constructor(fetch: Fetch, base: string, token: string, now: () => number = Date.now) {
    this.fetch = fetch
    this.base = base
    this.token = token
    this.now = now
  }

  /** A client for the configured address; throws for an address that would send the token in the clear. */
  static at(fetch: Fetch, url: string, token: string, now?: () => number): GitLab {
    return new GitLab(fetch, apiBase(url), token, now)
  }

  private async call(path: string, opts: { method?: string; text?: boolean } = {}): Promise<{ body: string; headers: Headers }> {
    let res: Response
    try {
      res = await this.fetch(`${this.base}${path}`, {
        method: opts.method ?? 'GET',
        headers: { 'PRIVATE-TOKEN': this.token, Accept: opts.text ? 'text/plain' : 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000)
      })
    } catch (e) {
      throw new GitlabError(`GitLab did not answer: ${(e as Error).message}`)
    }
    const headers: Record<string, string> = {}
    res.headers.forEach((v, k) => (headers[k] = v))
    const rate = rateOf(headers, this.now())
    if (rate) this.rate = rate
    if (res.status >= 300 && res.status < 400) throw new GitlabError('GitLab sent a redirect. Check the address in Settings → Forge.', res.status)
    if (!res.ok) {
      let msg = `GitLab answered ${res.status}`
      try {
        const j = (await res.json()) as { message?: unknown; error?: string; error_description?: string }
        msg = j.error_description ?? (typeof j.message === 'string' ? j.message : j.error) ?? msg
      } catch {
        /* not JSON */
      }
      if (res.status === 401) msg = 'The token was refused (expired or revoked).'
      if (res.status === 403 && opts.method === 'POST') msg = 'The token may only read. Retry and cancel need the api scope.'
      throw new GitlabError(msg, res.status)
    }
    return { body: await res.text(), headers: res.headers }
  }

  private async json<T>(path: string): Promise<T> {
    return JSON.parse((await this.call(path)).body) as T
  }

  private pid(w: ForgeWhere): string {
    return encodeURIComponent(w.project)
  }

  async test(): Promise<GitlabTest> {
    try {
      const me = await this.json<{ username?: string }>('/user')
      let scopes: string[] | null = null
      try {
        scopes = (await this.json<{ scopes?: string[] }>('/personal_access_tokens/self')).scopes ?? null
      } catch {
        /* GitLab before 15.5, or another kind of token */
      }
      const user = me.username ?? null
      const write = scopes ? scopes.includes('api') : null
      const msg = `Connected as @${user}${scopes ? ` · ${scopes.join(', ')}` : ''}${write === false ? ' · read only: retry and cancel need api' : ''}`
      return { ok: true, user, scopes, message: msg }
    } catch (e) {
      return { ok: false, user: null, scopes: null, message: (e as Error).message }
    }
  }

  /** The branch's merge request: the open one, else the newest. */
  async change(w: ForgeWhere, branch: string): Promise<{ change: ForgeChange; iid: number } | null> {
    const q = `source_branch=${encodeURIComponent(branch)}&order_by=updated_at&per_page=5`
    const list = await this.json<Mr[]>(`/projects/${this.pid(w)}/merge_requests?state=all&${q}`)
    const pick = list.find((m) => m.state === 'opened') ?? list[0]
    if (!pick) return null
    const [mr, approvals] = await Promise.all([
      this.json<Mr>(`/projects/${this.pid(w)}/merge_requests/${pick.iid}`),
      this.json<{ approved_by?: { user?: { username?: string } }[]; approvals_required?: number }>(`/projects/${this.pid(w)}/merge_requests/${pick.iid}/approvals`).catch(() => null)
    ])
    const jobs = mr.head_pipeline?.id ? await this.jobs(w, mr.head_pipeline.id).catch(() => []) : []
    return { change: toChange(mr, approvals, jobs), iid: mr.iid }
  }

  /** The branch's pipelines and, with a merge request, its merge request pipelines (ref refs/merge-requests/…). */
  async pipelines(w: ForgeWhere, branch: string, mr: number | null, n = 10): Promise<ForgePipeline[]> {
    const [own, ofMr] = await Promise.all([
      this.json<Pipe[]>(`/projects/${this.pid(w)}/pipelines?ref=${encodeURIComponent(branch)}&per_page=${n}`),
      mr ? this.json<Pipe[]>(`/projects/${this.pid(w)}/merge_requests/${mr}/pipelines?per_page=${n}`).catch(() => []) : Promise.resolve([])
    ])
    const by = new Map<number, Pipe>()
    for (const p of [...own, ...ofMr]) by.set(p.id, { ...by.get(p.id), ...p })
    return [...by.values()]
      .sort((a, b) => b.id - a.id)
      .slice(0, n)
      .map(toPipeline)
  }

  async jobs(w: ForgeWhere, pipeline: number): Promise<ForgeJob[]> {
    const list = await this.json<Job[]>(`/projects/${this.pid(w)}/pipelines/${pipeline}/jobs?per_page=100`)
    return list.map(toJob).sort((a, b) => a.id - b.id)
  }

  /** A job's trace so far: it grows while the job runs. */
  async log(w: ForgeWhere, job: number): Promise<{ text: string; done: boolean; pending: string | null }> {
    const [j, t] = await Promise.all([this.json<Job>(`/projects/${this.pid(w)}/jobs/${job}`), this.call(`/projects/${this.pid(w)}/jobs/${job}/trace`, { text: true })])
    const status = gitlabStatus(j.status)
    const done = status !== 'running' && status !== 'pending'
    const text = t.body.length > LOG_MAX ? t.body.slice(-LOG_MAX) : t.body
    return { text, done, pending: !text && !done ? 'The job has not written anything yet.' : null }
  }

  async act(w: ForgeWhere, what: 'retry' | 'cancel', target: 'pipeline' | 'job', id: number): Promise<void> {
    const kind = target === 'pipeline' ? 'pipelines' : 'jobs'
    await this.call(`/projects/${this.pid(w)}/${kind}/${id}/${what}`, { method: 'POST' })
  }

  /** Open merge requests the person wrote or is assigned to, and those that ask for their review. */
  async inbox(host: string, user: string | null): Promise<{ mine: ForgeItem[]; review: ForgeItem[] }> {
    type Hit = { iid: number; title: string; web_url: string; draft?: boolean; work_in_progress?: boolean; author?: { username?: string }; updated_at?: string; references?: { full?: string } }
    const item = (h: Hit): ForgeItem => ({
      kind: 'gitlab',
      host,
      project: (h.references?.full ?? '').replace(/!\d+$/, ''),
      number: h.iid,
      title: h.title,
      url: h.web_url,
      state: h.draft || h.work_in_progress ? 'draft' : 'open',
      author: h.author?.username ?? null,
      updatedAt: h.updated_at ?? ''
    })
    const me = user ?? (await this.json<{ username?: string }>('/user')).username ?? null
    const [created, assigned, review] = await Promise.all([
      this.json<Hit[]>('/merge_requests?scope=created_by_me&state=opened&per_page=50'),
      this.json<Hit[]>('/merge_requests?scope=assigned_to_me&state=opened&per_page=50'),
      me ? this.json<Hit[]>(`/merge_requests?scope=all&state=opened&reviewer_username=${encodeURIComponent(me)}&per_page=50`) : Promise.resolve([])
    ])
    const mine = new Map<string, ForgeItem>()
    for (const h of [...created, ...assigned]) mine.set(h.web_url, item(h))
    return { mine: [...mine.values()], review: review.map(item) }
  }
}
