// The daemon's side of the session tools (shared/session-tools.mts): it checks every call, keeps progress, results
// and proposals on the session (sessions.json), keeps wakes in wakes.json, polls what wakes wait for, and types a
// wake's message into its session at the session's next free turn. A session acts on itself only; the app acts for
// the user (cancel, dismiss).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { panelArgs } from '../shared/panel.mts'
import { canDeliver } from '../shared/subsessions.mts'
import {
  checksOutcome,
  Coalescer,
  isSessionTool,
  Limiter,
  notifyArgs,
  NOTIFY_EVERY_MS,
  type OpenView,
  prOutcome,
  type Progress,
  progressArgs,
  PROGRESS_EVERY_MS,
  proposalArgs,
  PROPOSALS_MAX,
  resultArgs,
  RESULTS_MAX,
  runOutcome,
  type SessionToolEvent,
  type SessionToolName,
  shortId,
  type Wake,
  wakeArgs,
  wakeMessage,
  WAKES_MAX,
  wakeView,
  watchText
} from '../shared/session-tools.mts'
import { checkTarget, expand, foldersOf } from './panel.mts'
import { Registry } from './registry.mts'
import type { Sessions } from './sessions.mts'
import { STATE } from './state.mts'

/** Runs gh; its output, also when it exits non-zero with output (`gh pr checks` exits 8 while checks are pending). */
export type Gh = (args: string[]) => Promise<string | null>

export const runGh: Gh = (args) =>
  new Promise((ok) => {
    execFile('gh', args, { timeout: 20_000, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } }, (err, out) =>
      ok(out?.trim() ? out : err ? null : out)
    )
  })

export interface ToolOptions {
  /** Windows listening for events (the daemon's /events sockets): a view or a notification nobody sees is said so. */
  listeners?: () => number
  /** The tools turned off in config.json, read per call. */
  off?: () => Promise<string[]>
  gh?: Gh
  /** How often due wakes are looked for (ms), and how often one condition is asked of gh. */
  pollMs?: number
  ghEveryMs?: number
  clock?: () => number
  progressEveryMs?: number
  notifyEveryMs?: number
  /** A proposal's project (id or name) to the project's id; throws when there is none such. */
  project?: (ref: string) => string
  /** Where wakes are kept (default <state>/wakes.json). */
  file?: string
}

type Http = { code: number; data: unknown }
type Done = { done: boolean; why: string }

/** A session is done with its turn when it is my turn: stopped, archived, or waiting with nothing on its way. */
const turnOver = (s: Pick<Session, 'running' | 'archived' | 'status' | 'waitsOn' | 'queued'>): Done =>
  s.archived
    ? { done: true, why: 'was archived' }
    : !s.running && !s.queued
      ? { done: true, why: 'stopped' }
      : s.status === 'waiting' && !s.waitsOn
        ? { done: true, why: 'ended its turn' }
        : { done: false, why: '' }

const nameOf = (s: Pick<Session, 'key' | 'name'>): string => s.key ?? s.name
const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export class SessionTools {
  private wakes: Wake[] = []
  private readonly registry: Registry<Wake>
  private readonly progress: Coalescer<Progress>
  private readonly notifyLimit: Limiter
  /** The last state seen of each session, to tell a turn's end from a repeat. */
  private prev = new Map<string, Done & { running: boolean }>()
  private timer: NodeJS.Timeout | null = null
  private polling = false
  private readonly now: () => number
  private readonly sessions: Sessions
  private readonly emit: (e: DaemonEvent) => void
  private readonly opts: ToolOptions

  constructor(sessions: Sessions, emit: (e: DaemonEvent) => void, opts: ToolOptions = {}) {
    this.sessions = sessions
    this.emit = emit
    this.opts = opts
    this.now = opts.clock ?? Date.now
    this.registry = new Registry<Wake>(opts.file ?? join(STATE, 'wakes.json'), () => this.wakes)
    this.progress = new Coalescer<Progress>(opts.progressEveryMs ?? PROGRESS_EVERY_MS, (id, p) => {
      const s = this.sessions.find(id)
      // A turn that ended meanwhile took its progress along.
      if (s && !turnOver(s).done) this.sessions.update(s, { progress: p })
    }, this.now)
    this.notifyLimit = new Limiter(opts.notifyEveryMs ?? NOTIFY_EVERY_MS, this.now)
  }

  async load(): Promise<void> {
    const known = new Set(this.sessions.list().map((s) => s.id))
    this.wakes = (await this.registry.load()).filter((w) => w && known.has(w.session) && typeof w.due === 'string')
    for (const s of this.sessions.list()) {
      // A daemon restart ends every turn: no progress survives it.
      if (s.progress) this.sessions.update(s, { progress: null })
      this.prev.set(s.id, { ...turnOver(s), running: s.running })
    }
    for (const id of new Set(this.sessions.list().map((s) => s.id))) this.show(id)
    void this.registry.save()
    this.timer = setInterval(() => void this.poll(), this.opts.pollMs ?? 15_000)
    this.timer.unref()
    void this.poll()
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.registry.close()
  }

  /** Pending and ready wakes (for tests). */
  list(session?: string): Wake[] {
    return this.wakes.filter((w) => !session || w.session === session)
  }

  /** Every daemon event goes past here: a turn's end clears progress, ends watches, and lets ready wakes in. */
  observe(e: DaemonEvent): void {
    if (e.type === 'removed') {
      this.progress.drop(e.id)
      this.prev.delete(e.id)
      const before = this.wakes.length
      this.wakes = this.wakes.filter((w) => w.session !== e.id)
      for (const w of this.wakes) if (w.state === 'pending' && w.when?.kind === 'session' && w.when.session === e.id) this.ready(w, `${w.when.name} was removed`)
      if (this.wakes.length !== before) void this.registry.save()
      return
    }
    if (e.type !== 'session') return
    const s = e.session
    const was = this.prev.get(s.id)
    const now = turnOver(s)
    this.prev.set(s.id, { ...now, running: s.running })
    // Outside the event: what follows sends the session again.
    queueMicrotask(() => {
      if (now.done && (!was || !was.done)) {
        this.progress.drop(s.id)
        if (s.progress) this.sessions.update(s, { progress: null })
        for (const w of this.wakes)
          if (w.state === 'pending' && w.when?.kind === 'session' && w.when.session === s.id) this.ready(w, `${nameOf(s)} ${now.why}`)
      }
      this.deliver(s)
    })
  }

  /** A tool call from the session itself. */
  async call(s: Session, name: SessionToolName, a: Record<string, unknown>): Promise<unknown> {
    if ((await this.opts.off?.().catch((): string[] => []))?.includes(name)) throw new Error(`${name} is turned off in LARP's settings`)
    const at = new Date(this.now())
    switch (name) {
      case 'set_progress': {
        const p = progressArgs(a, at)
        if (!p) {
          this.progress.drop(s.id)
          if (s.progress) this.sessions.update(s, { progress: null })
          return { cleared: true }
        }
        return this.progress.push(s.id, p) ? { shown: true } : { shown: `within ${Math.round((this.opts.progressEveryMs ?? PROGRESS_EVERY_MS) / 1000)} s` }
      }
      case 'wake_me':
        return this.wakeMe(s, a, at)
      case 'attach_result': {
        const r = resultArgs(a, shortId('r'), at)
        if (r.kind === 'file') {
          const f = await this.allowedFile(s, r.path!)
          r.path = f.path
          r.size = f.size
        }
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

  /** The routes under /sessions/:id/: the session's own tool calls, the app's cancel and dismiss. */
  async http(s: Session, rest: string[], method: string, body: () => Promise<Record<string, unknown>>, from: { app: boolean; caller?: Session }): Promise<Http | null> {
    const [what, id] = rest
    if (what === 'tool' && id && method === 'POST') {
      if (!from.caller || from.caller.id !== s.id) return { code: 403, data: { error: 'a session uses these tools on itself only' } }
      const name = decodeURIComponent(id)
      if (!isSessionTool(name)) return { code: 404, data: { error: `no tool ${name}` } }
      return { code: 200, data: await this.call(s, name, await body()) }
    }
    if (what === 'results' && !id && method === 'GET') return { code: 200, data: await this.resultsOf(s) }
    if (!['results', 'wakes', 'proposals'].includes(what) || !id || method !== 'DELETE') return null
    if (!from.app) return { code: 403, data: { error: 'only the user cancels or dismisses' } }
    const key = decodeURIComponent(id)
    if (what === 'results') this.sessions.update(s, { results: (s.results ?? []).filter((r) => r.id !== key) })
    else if (what === 'proposals') this.sessions.update(s, { proposals: (s.proposals ?? []).filter((p) => p.id !== key) })
    else {
      this.wakes = this.wakes.filter((w) => !(w.session === s.id && w.id === key))
      this.saveAndShow(s.id)
    }
    return { code: 200, data: s }
  }

  private async wakeMe(s: Session, a: Record<string, unknown>, at: Date): Promise<unknown> {
    const mine = this.wakes.filter((w) => w.session === s.id)
    const action = typeof a.action === 'string' && a.action ? a.action : 'set'
    const out = (w: Wake) => ({ id: w.id, why: w.why, at: clock(Date.parse(w.due)), ...(w.when ? { watch: watchText(w.when) } : {}), ...(w.state === 'ready' ? { ready: true } : {}) })
    if (action === 'list') return mine.map(out)
    if (action === 'cancel') {
      const id = typeof a.id === 'string' ? a.id.trim() : ''
      if (!mine.some((w) => w.id === id)) throw new Error(id ? `no wake ${id}; wake_me list shows them` : 'id missing')
      this.wakes = this.wakes.filter((w) => w.id !== id)
      this.saveAndShow(s.id)
      return { cancelled: id }
    }
    if (action !== 'set') throw new Error('action: set, list or cancel')
    if (mine.filter((w) => w.state === 'pending').length >= WAKES_MAX) throw new Error(`at most ${WAKES_MAX} pending wakes; cancel one first`)
    const w = wakeArgs(a, s.id, at, (ref) => {
      const x = this.sessions.find(ref)
      return x ? { id: x.id, name: nameOf(x) } : null
    }, shortId('w'))
    if (w.when?.kind === 'session') {
      const t = this.sessions.find(w.when.session)!
      const d = turnOver(t)
      if (d.done) throw new Error(`${nameOf(t)} ${d.why === 'ended its turn' ? 'is not working now' : d.why}: nothing to wait for`)
    }
    this.wakes.push(w)
    this.saveAndShow(s.id)
    return { id: w.id, ...(w.when ? { watch: watchText(w.when), until: clock(Date.parse(w.due)) } : { at: clock(Date.parse(w.due)) }), note: 'End your turn; LARP types the message in when it is due.' }
  }

  /** A file the session may hand over: under its folders or the temp folder, and a regular file. Read: its size only. */
  private async allowedFile(s: Session, p: string): Promise<{ path: string; size: number }> {
    const rel = !(p.startsWith('/') || p === '~' || p.startsWith('~/'))
    const tries = rel ? foldersOf(s).map((d) => expand(p, d)) : [expand(p, '/')]
    for (const t of tries) {
      const real = await realpath(t).catch(() => null)
      if (!real) continue
      const roots = await Promise.all([...foldersOf(s), tmpdir()].map((d) => realpath(d).catch(() => d)))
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

  private saveAndShow(id: string): void {
    void this.registry.save()
    this.show(id)
  }

  /** Put the session's wakes on it, for the app. */
  private show(id: string): void {
    const s = this.sessions.find(id)
    if (!s) return
    const views = this.wakes.filter((w) => w.session === id).map(wakeView)
    if (JSON.stringify(views) !== JSON.stringify(s.wakes ?? [])) this.sessions.update(s, { wakes: views })
  }

  private ready(w: Wake, what: string): void {
    w.state = 'ready'
    w.text = wakeMessage(w, what)
    this.saveAndShow(w.session)
    const s = this.sessions.find(w.session)
    if (s) queueMicrotask(() => this.deliver(s))
  }

  /** Ready wakes go into the session in one message, once it can take one (as a lead's notes do). */
  private deliver(s: Session): void {
    const ready = this.wakes.filter((w) => w.session === s.id && w.state === 'ready')
    if (!ready.length || !canDeliver(s, s.running)) return
    if (s.archived) return
    try {
      this.sessions.say(s, ready.map((w) => w.text).join('\n\n'))
    } catch {
      return
    }
    this.wakes = this.wakes.filter((w) => !ready.includes(w))
    this.saveAndShow(s.id)
  }

  /** Wakes that are due, and the conditions to ask gh about. One poll at a time. */
  async poll(): Promise<void> {
    if (this.polling) return
    this.polling = true
    try {
      const now = this.now()
      const every = this.opts.ghEveryMs ?? 60_000
      for (const w of [...this.wakes]) {
        if (w.state !== 'pending' || !this.wakes.includes(w)) continue
        const s = this.sessions.find(w.session)
        // An archived session gets no message: its wakes go.
        if (!s || s.archived) {
          this.wakes = this.wakes.filter((x) => x !== w)
          this.saveAndShow(w.session)
          continue
        }
        if (w.when?.kind === 'session') {
          const t = this.sessions.find(w.when.session)
          if (!t) this.ready(w, `${w.when.name} was removed`)
          else if (turnOver(t).done) this.ready(w, `${nameOf(t)} ${turnOver(t).why}`)
        } else if (w.when && now - Date.parse(w.checkedAt ?? '1970-01-01') >= every) {
          w.checkedAt = new Date(now).toISOString()
          const met = await this.check(w.when).catch(() => null)
          if (met && this.wakes.includes(w) && w.state === 'pending') this.ready(w, met)
        }
        if (w.state === 'pending' && now >= Date.parse(w.due))
          this.ready(w, w.when ? `stopped watching ${watchText(w.when)} at ${clock(now)}: not done yet` : `it is ${clock(now)}, the time you set`)
      }
      for (const s of this.sessions.list()) this.deliver(s)
    } finally {
      this.polling = false
    }
  }

  /** What gh says about a condition, as fixed words; null while it is not met. */
  private async check(c: NonNullable<Wake['when']>): Promise<string | null> {
    const gh = this.opts.gh ?? runGh
    const json = async <T,>(args: string[]): Promise<T | null> => {
      const out = await gh(args)
      try {
        return out ? (JSON.parse(out) as T) : null
      } catch {
        return null
      }
    }
    if (c.kind === 'ci' && c.run) {
      const r = await json<{ status?: string; conclusion?: string }>(['run', 'view', String(c.run), '-R', c.repo, '--json', 'status,conclusion'])
      const o = r && runOutcome(r)
      return o ? `CI run ${c.run} in ${c.repo} finished: ${/^\w+$/.test(o) ? o : 'done'}` : null
    }
    if (c.kind === 'ci' && c.pr) {
      const r = await json<{ bucket?: string; name?: string }[]>(['pr', 'checks', String(c.pr), '-R', c.repo, '--json', 'bucket,name'])
      const o = Array.isArray(r) ? checksOutcome(r) : null
      return o ? `CI for ${c.repo}#${c.pr} finished: ${o}` : null
    }
    if (c.kind === 'pr') {
      const r = await json<{ state?: string }>(['pr', 'view', String(c.pr), '-R', c.repo, '--json', 'state'])
      const o = r && prOutcome(r)
      return o ? `${c.repo}#${c.pr} was ${o}` : null
    }
    return null
  }
}
