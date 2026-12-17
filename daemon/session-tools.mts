// The daemon's side of the session tools (shared/session-tools.mts): it checks every call and keeps results and
// proposals on the session (sessions.json). A session acts on itself only; the app acts for the user (dismiss).
import { existsSync } from 'node:fs'
import { realpath, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, sep } from 'node:path'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { panelArgs } from '../shared/panel.mts'
import {
  isSessionTool,
  Limiter,
  mediaOf,
  notifyArgs,
  NOTIFY_EVERY_MS,
  type OpenView,
  proposalArgs,
  PROPOSALS_MAX,
  resultArgs,
  RESULTS_MAX,
  type Result,
  type SessionToolEvent,
  type SessionToolName,
  shortId
} from '../shared/session-tools.mts'
import { checkTarget, expand, foldersOf } from './panel.mts'
import type { Sessions } from './sessions.mts'
import { STATE } from './state.mts'

export interface ToolOptions {
  /** Windows listening for events (the daemon's /events sockets): a view or a notification nobody sees is said so. */
  listeners?: () => number
  /** The tools turned off in config.json, read per call. */
  off?: () => Promise<string[]>
  clock?: () => number
  notifyEveryMs?: number
  /** A proposal's project (id or name) to the project's id; throws when there is none such. */
  project?: (ref: string) => string
}

type Http = { code: number; data: unknown }

export class SessionTools {
  private readonly notifyLimit: Limiter
  private readonly now: () => number
  private readonly sessions: Sessions
  private readonly emit: (e: DaemonEvent) => void
  private readonly opts: ToolOptions

  constructor(sessions: Sessions, emit: (e: DaemonEvent) => void, opts: ToolOptions = {}) {
    this.sessions = sessions
    this.emit = emit
    this.opts = opts
    this.now = opts.clock ?? Date.now
    this.notifyLimit = new Limiter(opts.notifyEveryMs ?? NOTIFY_EVERY_MS, this.now)
  }

  /**
   * set_progress and wake_me were removed on 2026-12-11, a day after they came in (#71). A daemon from that day left
   * wakes.json and a progress line or wakes on some sessions: nothing reads them any more, so they go.
   */
  async load(file = join(STATE, 'wakes.json')): Promise<void> {
    await rm(file, { force: true }).catch(() => {})
    for (const s of this.sessions.list()) {
      const old = s as Session & { progress?: unknown; wakes?: unknown }
      if (!('progress' in old) && !('wakes' in old)) continue
      delete old.progress
      delete old.wakes
      this.sessions.update(s, {})
    }
  }

  /** A tool call from the session itself. */
  async call(s: Session, name: SessionToolName, a: Record<string, unknown>): Promise<unknown> {
    if ((await this.opts.off?.().catch((): string[] => []))?.includes(name)) throw new Error(`${name} is turned off in LARP's settings`)
    const at = new Date(this.now())
    switch (name) {
      case 'attach_result': {
        const r = resultArgs(a, shortId('r'), at)
        if (r.kind === 'file') {
          const f = await this.allowedFile(s, r.path!)
          r.path = f.path
          r.size = f.size
        }
        if (this.sessions.find(s.id) !== s) throw new Error('session is gone')
        const results = [...(s.results ?? []), r].slice(-RESULTS_MAX)
        this.sessions.update(s, { results })
        return { attached: r.id, title: r.title }
      }
      case 'open_view': {
        const view = await this.viewOf(s, a)
        return this.send(s, { tool: 'open_view', view, id: shortId('v') }, { opened: view.kind })
      }
      case 'propose_session': {
        const open = s.proposals ?? []
        if (open.length >= PROPOSALS_MAX) throw new Error(`at most ${PROPOSALS_MAX} open proposals; the user has not answered ${open.map((p) => `"${p.title}"`).join(', ')}`)
        const raw = typeof a.dir === 'string' && a.dir.trim() ? a.dir.trim() : null
        const dir = raw ? expand(raw, s.cwd ?? s.dir) : s.dir
        if (raw && !(await stat(dir).then((x) => x.isDirectory(), () => false))) throw new Error(`dir ${raw} is not a folder`)
        const p = proposalArgs(a, dir, shortId('p'), at)
        if (p.project) p.project = this.opts.project ? this.opts.project(p.project) : null
        this.sessions.update(s, { proposals: [...open, p] })
        return { proposed: p.id, note: 'The user sees a card with Start and Dismiss. Nothing starts until they click Start.' }
      }
      case 'notify': {
        const n = notifyArgs(a)
        const wait = this.notifyLimit.take(s.id)
        if (wait) throw new Error(`not sent: one notification per ${Math.round((this.opts.notifyEveryMs ?? NOTIFY_EVERY_MS) / 1000)} s; the next in ${Math.ceil(wait / 1000)} s`)
        return this.send(s, { tool: 'notify', level: n.level, text: n.text, id: shortId('n') }, { sent: n.level })
      }
    }
  }

  /** A game_review result comes from the live OMP adapter. It can name captures in Codex's visualization folder. */
  async ompReviewMedia(s: Session, paths: readonly string[]): Promise<void> {
    if (s.agent !== 'omp' || (await this.opts.off?.().catch((): string[] => []))?.includes('attach_result')) return
    const visualizationRoots = [join(homedir(), '.codex', 'visualizations')]
    const codexHome = process.env.CODEX_HOME
    if (codexHome && isAbsolute(codexHome)) visualizationRoots.push(join(codexHome, 'visualizations'))
    const media: Result[] = []
    for (const path of new Set(paths.filter((path) => isAbsolute(path) && mediaOf(path)).slice(0, RESULTS_MAX))) {
      const file = await this.allowedFile(s, path, visualizationRoots).catch(() => null)
      if (!file || !mediaOf(file.path) || media.some((item) => item.path === file.path)) continue
      media.push({ ...resultArgs({ path }, shortId('r'), new Date(this.now())), ...file, media: mediaOf(file.path) })
    }
    if (!media.length || this.sessions.find(s.id) !== s) return
    this.sessions.update(s, { results: [...(s.results ?? []), ...media].slice(-RESULTS_MAX) })
  }

  /** The routes under /sessions/:id/: the session's own tool calls, the app dismisses results. */
  async http(s: Session, rest: string[], method: string, body: () => Promise<Record<string, unknown>>, from: { app: boolean; caller?: Session }): Promise<Http | null> {
    const [what, id] = rest
    if (what === 'tool' && id && method === 'POST') {
      if (!from.caller || from.caller.id !== s.id) return { code: 403, data: { error: 'a session uses these tools on itself only' } }
      const name = decodeURIComponent(id)
      if (!isSessionTool(name)) return { code: 404, data: { error: `no tool ${name}` } }
      return { code: 200, data: await this.call(s, name, await body()) }
    }
    if (what === 'results' && !id && method === 'GET') return { code: 200, data: await this.resultsOf(s) }
    if (!['results', 'proposals'].includes(what) || !id || method !== 'DELETE') return null
    if (!from.app) return { code: 403, data: { error: 'only the user dismisses' } }
    const key = decodeURIComponent(id)
    if (what === 'results') this.sessions.update(s, { results: (s.results ?? []).filter((r) => r.id !== key) })
    else this.sessions.update(s, { proposals: (s.proposals ?? []).filter((p) => p.id !== key) })
    return { code: 200, data: s }
  }

  /** A file the session may hand over: under its folders or the temp folder, and a regular file. Read: its size only. */
  private async allowedFile(s: Session, p: string, extraRoots: readonly string[] = []): Promise<{ path: string; size: number }> {
    const rel = !(p.startsWith('/') || p === '~' || p.startsWith('~/'))
    const tries = rel ? foldersOf(s).map((d) => expand(p, d)) : [expand(p, '/')]
    for (const t of tries) {
      const real = await realpath(t).catch(() => null)
      if (!real) continue
      const roots = await Promise.all([...foldersOf(s), tmpdir(), ...extraRoots].map((d) => realpath(d).catch(() => d)))
      if (!roots.some((r) => real === r || real.startsWith(r.endsWith(sep) ? r : r + sep)))
        throw new Error(`path: only files in this session's folder or ${tmpdir()} can be attached`)
      const st = await stat(real)
      if (!st.isFile()) throw new Error(`${p} is not a file`)
      return { path: real, size: st.size }
    }
    throw new Error(`no file ${p}`)
  }

  private async resultsOf(s: Session): Promise<(NonNullable<Session['results']>[number] & { gone: boolean })[]> {
    return (s.results ?? []).map((r) => ({ ...r, gone: r.kind === 'file' && !existsSync(r.path!) }))
  }

  private async viewOf(s: Session, a: Record<string, unknown>): Promise<OpenView> {
    const given = (['url', 'path', 'changes', 'reload'] as const).filter((k) => a[k] != null && a[k] !== '' && a[k] !== false)
    if (given.length !== 1) throw new Error('give exactly one of url, path, changes or reload')
    const k = given[0]
    if (k === 'reload') return { kind: 'reload' }
    const show =
      k === 'url'
        ? panelArgs({ kind: 'url', url: a.url })
        : k === 'path'
          ? panelArgs({ kind: 'file', path: a.path, line: a.line })
          : panelArgs({ kind: 'changes', range: typeof a.changes === 'string' ? a.changes : undefined })
    const r = await checkTarget(s, show, async () => null)
    if (show.target.kind === 'url') return { kind: 'url', url: show.target.url }
    if (show.target.kind === 'file') return { kind: 'file', path: String(r.path), line: show.target.line }
    return { kind: 'changes', range: show.target.kind === 'changes' ? show.target.range : null }
  }

  private send(s: Session, event: SessionToolEvent, out: Record<string, unknown>): Record<string, unknown> {
    this.emit({ type: 'session-tool', session: s.id, event })
    const n = this.opts.listeners?.() ?? 1
    return n ? out : { ...out, note: "LARP's window is not open, so the user did not see it." }
  }
}
