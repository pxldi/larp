// The Forge panel's main side: which forge a session's repository is on, and its pull or merge request and
// pipelines. The renderer names a session and numeric ids only; the folder, remote, host and project come from
// here. No electron import: gh, fetch and the token store are passed in.
import { execFile } from 'node:child_process'
import {
  branchOk,
  dotOf,
  type DotStatus,
  type ForgeCan,
  forgeOf,
  type ForgeInbox,
  type ForgeJob,
  type ForgeLog,
  type ForgePipeline,
  type ForgeProblem,
  type ForgeView,
  type ForgeWhere,
  type GitlabInfo,
  type GitlabTest,
  hintOf,
  isLive,
  LOG_MAX,
  parseRemote,
  parseRemotes,
  pickRemote,
  pollDelay
} from '../../../shared/forge.mts'
import { findRepo } from '../../../shared/vcs.mts'
import { type Gh, GhError, GitHub } from './github.mts'
import { type Fetch, GitLab } from './gitlab.mts'
import type { ForgeTokens } from './tokens.mts'

/** The folder a session works in, as main knows it. */
export interface SessionDir {
  dir: string
}

const TRUNK = new Set(['main', 'master', 'develop', 'trunk'])
const CAN: Record<'github' | 'gitlab', ForgeCan> = {
  github: { retryPipeline: true, cancelPipeline: true, retryJob: true, cancelJob: false },
  gitlab: { retryPipeline: true, cancelPipeline: true, retryJob: true, cancelJob: true }
}
const NONE: ForgeCan = { retryPipeline: false, cancelPipeline: false, retryJob: false, cancelJob: false }

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((ok) =>
    execFile('git', args, { cwd, timeout: 5000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (err, out) => ok(err ? null : out))
  )
}

/** Where a session's repository is on a forge, or why it is not. */
export interface Context {
  where: ForgeWhere | null
  branch: string | null
  problem: ForgeProblem | null
  hint: string | null
}

export interface ForgeDeps {
  session: (id: string) => SessionDir | null
  gh: Gh
  fetch: Fetch
  tokens: ForgeTokens
  now?: () => number
}

const idOk = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

export class ForgeService {
  private ghHosts: { at: number; missing: boolean; hosts: string[] } | null = null
  private contexts = new Map<string, { at: number; ctx: Context }>()
  private pipes = new Map<string, { at: number; list: ForgePipeline[] }>()
  readonly github: GitHub
  private o: ForgeDeps

  constructor(o: ForgeDeps) {
    this.o = o
    this.github = new GitHub(o.gh, this.now)
  }

  private now = (): number => (this.o.now ?? Date.now)()

  private async gitlab(): Promise<GitLab | null> {
    const [url, token] = [await this.o.tokens.url(), await this.o.tokens.token()]
    return url && token ? GitLab.at(this.o.fetch, url, token, this.now) : null
  }

  /** The hosts gh is logged in to; asked again after five minutes, or after one while it says none. */
  private async hosts(): Promise<{ missing: boolean; hosts: string[] }> {
    const h = this.ghHosts
    // Logged out: asked again soon, so a gh auth login in a terminal shows here within a poll or two.
    const ttl = h && h.hosts.length ? 5 * 60_000 : 20_000
    if (h && this.now() - h.at < ttl) return h
    const r = await this.github.hosts()
    this.ghHosts = { at: this.now(), ...r }
    return r
  }

  async context(session: string, maxAge = 15_000): Promise<Context> {
    const hit = this.contexts.get(session)
    if (hit && this.now() - hit.at < maxAge) return hit.ctx
    const ctx = await this.detect(session)
    this.contexts.set(session, { at: this.now(), ctx })
    return ctx
  }

  private async detect(session: string): Promise<Context> {
    const s = this.o.session(session)
    const no = (problem: ForgeProblem, hint?: string, where: ForgeWhere | null = null, branch: string | null = null): Context => ({
      where,
      branch,
      problem,
      hint: hint ?? hintOf(problem, { host: where?.host, branch })
    })
    if (!s) return no('no-repo', 'This session is gone.')
    const repo = await findRepo(s.dir).catch(() => null)
    if (!repo) return no('no-repo')
    if (repo.vcs === 'hg') return no('no-repo', 'A Mercurial repository: the Forge panel follows git remotes only.')
    const branch = (await git(s.dir, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() || null
    const remotes = parseRemotes((await git(s.dir, ['remote', '-v'])) ?? '')
    if (!remotes.length) return no('no-remote', undefined, null, branch)
    const upstream = branch && branchOk(branch) ? (await git(s.dir, ['config', '--get', `branch.${branch}.remote`]))?.trim() || null : null
    const remote = pickRemote(remotes, upstream)!
    const gl = await this.o.tokens.url()
    const gh = await this.hosts()
    const where = forgeOf(remote.url, { gitlab: gl, ghHosts: gh.hosts })
    if (!where) {
      return no('no-forge', hintOf('no-forge', { host: parseRemote(remote.url)?.host }), null, branch)
    }
    const w: ForgeWhere = { kind: where.kind, host: where.host, project: where.project, web: where.web }
    if (!branch || !branchOk(branch)) return no('no-branch', undefined, w, null)
    if (w.kind === 'github') {
      if (gh.missing) return no('no-gh', undefined, w, branch)
      if (!gh.hosts.includes(w.host)) return no('logged-out', undefined, w, branch)
    } else if (!where.known || !(await this.o.tokens.token())) return no('no-token', undefined, w, branch)
    return { where: w, branch, problem: null, hint: null }
  }

  /** `fresh` (the Refresh button): remote, login and token are looked at again. */
  async view(session: string, fresh = false): Promise<ForgeView> {
    if (fresh) this.ghHosts = null
    const ctx = await this.context(session, fresh ? 0 : 15_000)
    const base = { where: ctx.where, branch: ctx.branch, problem: ctx.problem, hint: ctx.hint, change: null, pipelines: [], can: NONE, rate: null }
    if (ctx.problem || !ctx.where || !ctx.branch) return { ...base, nextMs: ctx.problem === 'logged-out' || ctx.problem === 'no-token' ? 30_000 : 120_000 }
    const w = ctx.where
    const b = ctx.branch
    try {
      let change: ForgeView['change'] = null
      let pipelines: ForgePipeline[]
      let rate
      if (w.kind === 'github') {
        ;[change, pipelines] = await Promise.all([TRUNK.has(b) ? null : this.github.change(w, b), this.github.pipelines(w, b)])
        rate = this.github.rate
      } else {
        const gl = (await this.gitlab())!
        const mr = TRUNK.has(b) ? null : await gl.change(w, b)
        change = mr?.change ?? null
        pipelines = await gl.pipelines(w, b, mr?.iid ?? null)
        rate = gl.rate
      }
      this.pipes.set(`${w.kind}:${w.host}:${w.project}:${b}`, { at: this.now(), list: pipelines })
      const live = pipelines.some((p) => isLive(p.status))
      return { ...base, change, pipelines, can: CAN[w.kind], rate, nextMs: pollDelay({ live, rate, now: this.now() }) }
    } catch (e) {
      // gh lost its login since the hosts were read: say so instead of a raw error.
      if (e instanceof GhError && /auth|login|401/i.test(e.message)) this.ghHosts = null
      return { ...base, problem: 'error', hint: `${(e as Error).message}`, nextMs: pollDelay({ live: false, rate: null, now: this.now(), error: true }) }
    }
  }

  private async ready(session: string): Promise<{ w: ForgeWhere; branch: string }> {
    const ctx = await this.context(session)
    if (!ctx.where || !ctx.branch || ctx.problem) throw new Error(ctx.hint ?? 'No forge for this session.')
    return { w: ctx.where, branch: ctx.branch }
  }

  async jobs(session: string, pipeline: unknown): Promise<ForgeJob[]> {
    if (!idOk(pipeline)) throw new Error('Not a pipeline')
    const { w } = await this.ready(session)
    return w.kind === 'github' ? this.github.jobs(w, pipeline) : (await this.gitlab())!.jobs(w, pipeline)
  }

  async log(session: string, job: unknown): Promise<ForgeLog> {
    if (!idOk(job)) throw new Error('Not a job')
    const { w } = await this.ready(session)
    const r = w.kind === 'github' ? await this.github.log(w, job) : await (await this.gitlab())!.log(w, job)
    const cut = Math.max(0, r.text.length - LOG_MAX)
    return { text: cut ? r.text.slice(cut) : r.text, cut, pending: r.pending, done: r.done }
  }

  async act(session: string, what: unknown, target: unknown, id: unknown): Promise<void> {
    if ((what !== 'retry' && what !== 'cancel') || (target !== 'pipeline' && target !== 'job') || !idOk(id)) throw new Error('Not an action')
    const { w, branch } = await this.ready(session)
    if (w.kind === 'github') {
      const run = this.pipes.get(`${w.kind}:${w.host}:${w.project}:${branch}`)?.list.find((p) => p.id === id)
      await this.github.act(w, what, target, id, run?.status === 'failed')
    } else await (await this.gitlab())!.act(w, what, target, id)
    this.pipes.clear()
  }

  /** The pipeline dot per session: the newest commit's pipelines. Sessions without a forge are left out. */
  async dots(sessions: unknown): Promise<Record<string, DotStatus>> {
    const ids = Array.isArray(sessions) ? sessions.filter((x): x is string => typeof x === 'string').slice(0, 200) : []
    const out: Record<string, DotStatus> = {}
    const asked = new Map<string, Promise<ForgePipeline[] | null>>()
    await Promise.all(
      ids.map(async (id) => {
        const ctx = await this.context(id, 60_000).catch(() => null)
        if (!ctx?.where || !ctx.branch || ctx.problem) return
        const w = ctx.where
        const b = ctx.branch
        const key = `${w.kind}:${w.host}:${w.project}:${b}`
        let p = asked.get(key)
        if (!p) {
          const hit = this.pipes.get(key)
          p =
            hit && this.now() - hit.at < 20_000
              ? Promise.resolve(hit.list)
              : (w.kind === 'github' ? this.github.pipelines(w, b, 5) : this.gitlab().then((g) => g!.pipelines(w, b, null, 5)))
                  .then((list) => {
                    this.pipes.set(key, { at: this.now(), list })
                    return list
                  })
                  .catch(() => null)
          asked.set(key, p)
        }
        const list = await p
        const d = list ? dotOf(list) : null
        if (d) out[id] = d
      })
    )
    return out
  }

  /** The person's open PRs and MRs and their review requests, on github.com and the GitLab in Settings. */
  async inbox(): Promise<ForgeInbox> {
    const out: ForgeInbox = { mine: [], review: [], notes: [] }
    const gh = await this.hosts()
    const tasks: Promise<void>[] = []
    if (gh.missing) out.notes.push('GitHub: the gh CLI is not installed.')
    else if (!gh.hosts.includes('github.com')) out.notes.push('GitHub: gh is not logged in. Run gh auth login.')
    else
      tasks.push(
        this.github.inbox('github.com').then(
          (r) => void (out.mine.push(...r.mine), out.review.push(...r.review)),
          (e: Error) => void out.notes.push(`GitHub: ${e.message}`)
        )
      )
    const info = await this.o.tokens.info()
    const gl = await this.gitlab()
    if (gl && info.url)
      tasks.push(
        gl.inbox(new URL(info.url).host, info.user).then(
          (r) => void (out.mine.push(...r.mine), out.review.push(...r.review)),
          (e: Error) => void out.notes.push(`GitLab: ${e.message}`)
        )
      )
    else out.notes.push('GitLab: no token in Settings → Forge.')
    await Promise.all(tasks)
    const newest = (a: { updatedAt: string }, b: { updatedAt: string }): number => b.updatedAt.localeCompare(a.updatedAt)
    out.mine.sort(newest)
    out.review.sort(newest)
    return out
  }

  async gitlabInfo(): Promise<GitlabInfo> {
    return this.o.tokens.info()
  }

  /** Test a token: the one typed, else the stored one. */
  async testGitlab(url: unknown, token: unknown): Promise<GitlabTest> {
    if (typeof url !== 'string') return { ok: false, user: null, scopes: null, message: 'No address.' }
    const t = typeof token === 'string' && token.trim() ? token.trim() : await this.o.tokens.token()
    if (!t) return { ok: false, user: null, scopes: null, message: 'No token.' }
    try {
      return await GitLab.at(this.o.fetch, url.trim(), t, this.now).test()
    } catch (e) {
      return { ok: false, user: null, scopes: null, message: (e as Error).message }
    }
  }

  /** Test, then keep: a token GitLab refuses is not stored. */
  async setGitlab(url: unknown, token: unknown): Promise<GitlabInfo> {
    if (typeof url !== 'string' || typeof token !== 'string' || !token.trim()) throw new Error('An address and a token, please.')
    const r = await this.testGitlab(url, token)
    if (!r.ok) throw new Error(r.message)
    const info = await this.o.tokens.set(url.trim().replace(/\/+$/, ''), token.trim(), r.user)
    this.contexts.clear()
    return info
  }

  async removeGitlab(): Promise<GitlabInfo> {
    const info = await this.o.tokens.remove()
    this.contexts.clear()
    return info
  }
}

/** Run gh with no prompts and no pager. ENOENT says gh is not installed. */
export const runGh =
  (env: NodeJS.ProcessEnv = process.env): Gh =>
  (args) =>
    new Promise((ok) =>
      execFile(
        'gh',
        args,
        { timeout: 30_000, maxBuffer: LOG_MAX * 2, env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_PAGER: '', CLICOLOR_FORCE: '0' } },
        (err, out, errOut) => {
          const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? Number((err as NodeJS.ErrnoException).code) : 1) : 0
          ok({ code, out: String(out ?? ''), err: String(errOut ?? ''), missing: (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' })
        }
      )
    )
