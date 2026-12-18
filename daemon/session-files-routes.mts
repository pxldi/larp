// Daemon HTTP route handlers for session files, media, VCS diffs, and code reviews.
// Keeps daemon.mts clean while giving both local and remote clients identical security checks.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import type { HeldReview, RangePick, Review } from '../shared/review.mts'
import { ReviewOutbox } from '../shared/review-outbox.mts'
import { ReviewStore } from '../shared/review-store.mts'
import { adapterOf, findRepo, hgWorktree, isNode, rangeChanges, type Repo, repoText, resolveRange, revisions } from '../shared/vcs.mts'
import { changes, locate, Mentions, readRef, Trees, type Where } from './files.mts'
import { mediaMimeForPath, streamMediaFile } from './media.mts'
import { checkRoot, repoChoices } from './repo-choices.mts'
import { STATE } from './state.mts'

export interface SessionWorkspaceDeps {
  getSession: (id: string) => Session | undefined
  say: (id: string, text: string) => Promise<void>
  emit: (e: DaemonEvent) => void
  stateDir?: string
}

export class SessionWorkspace {
  readonly mentions = new Mentions()
  readonly trees = new Trees()
  readonly reviews: ReviewStore
  readonly outbox: ReviewOutbox
  private readonly deps: SessionWorkspaceDeps
  private unwatchReviews: (() => void) | null = null

  constructor(deps: SessionWorkspaceDeps) {
    this.deps = deps
    const dir = deps.stateDir ?? STATE
    this.reviews = new ReviewStore(join(dir, 'reviews'))
    this.outbox = new ReviewOutbox(join(dir, 'review-outbox.json'), {
      session: (id) => deps.getSession(id),
      review: async (session, id) => (await this.reviews.list(session)).find((r) => r.id === id),
      say: (id, text) => deps.say(id, text),
      sent: async (session, id, ns, at) => {
        await this.reviews.update(session, id, (r) =>
          r ? { ...r, updated: at, comments: r.comments.map((c) => (ns.includes(c.n) ? { ...c, sent: at, status: 'open' as const, updated: at } : c)) } : undefined
        )
      },
      changed: (session) => deps.emit({ type: 'reviews', session })
    })
  }

  async start(): Promise<void> {
    this.unwatchReviews = this.reviews.watch((session) => this.deps.emit({ type: 'reviews', session }))
    await this.outbox.ready()
    for (const id of this.outbox.sessions()) void this.outbox.deliver(id)
  }

  stop(): void {
    this.unwatchReviews?.()
    this.unwatchReviews = null
  }

  noteMentions(s: Session, items: { k: string; text?: unknown; args?: unknown }[]): void {
    if (!Array.isArray(items) || !items.length) return
    const bases = [...new Set([s.cwd, s.worktree?.path, s.dir].filter((d): d is string => !!d))]
    for (const it of items) this.mentions.note(s.id, it, bases, homedir())
  }

  onSessionUpdated(s: Session): void {
    if (!s.ask && s.running) void this.outbox.deliver(s.id)
  }

  forget(id: string): void {
    this.mentions.forget(id)
    this.trees.forget(id)
  }

  whereOf(s: Session): Where {
    const roots = [...new Set([s.dir, s.worktree?.path].filter((d): d is string => !!d))]
    return { roots, cwd: s.cwd ?? s.dir, home: homedir(), mentioned: (abs) => this.mentions.has(s.id, abs) }
  }

  private async changesDir(s: Session, root: string | null): Promise<string> {
    return root == null || root === '' ? (s.worktree?.path ?? s.dir) : checkRoot(root)
  }

  private async repoOf(s: Session, root: string | null): Promise<Repo> {
    const repo = await findRepo(await this.changesDir(s, root))
    if (!repo) throw new Error('Not a git or Mercurial repository.')
    return repo
  }

  /**
   * Handle `/sessions/:id/{media,files,vcs,reviews}` routes.
   * Returns `true` if handled (response already written), `false` otherwise.
   */
  async handle(
    s: Session,
    rest: string[],
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
    readJson: () => Promise<Record<string, unknown>>,
    sendJson: (res: ServerResponse, code: number, data: unknown) => void
  ): Promise<boolean> {
    const method = req.method ?? 'GET'
    const section = rest[0]

    // ---- Media streaming (images & range-seekable videos)
    if (section === 'media' && rest.length === 1 && (method === 'GET' || method === 'HEAD')) {
      const ref = url.searchParams.get('ref')
      if (!ref) {
        sendJson(res, 400, { error: 'ref query parameter is required' })
        return true
      }
      const at = await locate(this.whereOf(s), ref)
      if (!at.real) {
        sendJson(res, 404, { error: 'media file not found' })
        return true
      }
      const allowed = at.ok || (at.real === at.abs && s.results?.some((r) => r.kind === 'file' && r.media && r.path === at.real))
      if (!allowed || !mediaMimeForPath(at.real)) {
        sendJson(res, 403, { error: 'media file is not accessible for this session' })
        return true
      }
      await streamMediaFile(at.real, req, res)
      return true
    }

    // ---- Files (read, tree, find, repos)
    if (section === 'files') {
      const action = rest[1]
      if (action === 'read' && method === 'GET') {
        const ref = url.searchParams.get('ref') ?? ''
        sendJson(res, 200, await readRef(this.whereOf(s), ref))
        return true
      }
      if (action === 'tree' && method === 'POST') {
        const b = await readJson()
        const dirs = Array.isArray(b.dirs) ? b.dirs.map(String) : ['']
        const root = s.worktree?.path ?? s.dir
        sendJson(res, 200, await this.trees.tree(s.id, root, dirs, b.fresh === true))
        return true
      }
      if (action === 'find' && method === 'GET') {
        const q = url.searchParams.get('q') ?? ''
        const limit = Number(url.searchParams.get('limit')) || 500
        const root = s.worktree?.path ?? s.dir
        sendJson(res, 200, await this.trees.find(s.id, root, q, limit))
        return true
      }
      if (action === 'repos' && method === 'GET') {
        sendJson(res, 200, await repoChoices({ dir: s.worktree?.path ?? s.dir, more: [s.dir, s.cwd], configDir: s.configDir ?? null }))
        return true
      }
      return false
    }

    // ---- VCS (changes, revisions, resolve, diff, commits, show, text)
    if (section === 'vcs') {
      const action = rest[1]
      const rootParam = url.searchParams.get('root')
      if (action === 'changes' && method === 'GET') {
        const dir = await this.changesDir(s, rootParam)
        const repo = await findRepo(dir)
        sendJson(res, 200, repo?.vcs === 'hg' ? await hgWorktree(repo) : await changes(dir))
        return true
      }
      if (action === 'revisions' && method === 'GET') {
        const repo = await this.repoOf(s, rootParam).catch(() => null)
        sendJson(res, 200, await revisions(repo))
        return true
      }
      if (action === 'resolve' && method === 'POST') {
        const b = await readJson()
        const root = typeof b.root === 'string' ? b.root : null
        try {
          sendJson(res, 200, await resolveRange(await this.repoOf(s, root), b.pick as RangePick))
        } catch (e) {
          sendJson(res, 200, { error: (e as Error).message })
        }
        return true
      }
      if (action === 'diff' && method === 'GET') {
        const from = url.searchParams.get('from')
        const toRaw = url.searchParams.get('to')
        const to = toRaw === null || toRaw === '' ? null : toRaw
        if (!isNode(from) || (to !== null && !isNode(to))) {
          sendJson(res, 400, { error: 'Not a commit' })
          return true
        }
        sendJson(res, 200, await rangeChanges(await this.repoOf(s, rootParam), from, to))
        return true
      }
      if (action === 'commits' && method === 'GET') {
        const from = url.searchParams.get('from')
        const toRaw = url.searchParams.get('to')
        const to = toRaw === null || toRaw === '' ? null : toRaw
        if (!isNode(from) || (to !== null && !isNode(to))) {
          sendJson(res, 400, { error: 'Not a commit' })
          return true
        }
        const repo = await this.repoOf(s, rootParam)
        sendJson(res, 200, await adapterOf(repo).commits(repo, from, to))
        return true
      }
      if (action === 'show' && method === 'GET') {
        const node = url.searchParams.get('node')
        const filePath = url.searchParams.get('path')
        if (!isNode(node) || typeof filePath !== 'string' || !filePath || filePath.startsWith('-') || /[\0\n]/.test(filePath)) {
          sendJson(res, 400, { error: 'Not a file at a commit' })
          return true
        }
        const repo = await this.repoOf(s, rootParam)
        sendJson(res, 200, await adapterOf(repo).show(repo, node, filePath))
        return true
      }
      if (action === 'text' && method === 'GET') {
        const filePath = url.searchParams.get('path') ?? ''
        sendJson(res, 200, await repoText(await this.repoOf(s, rootParam), filePath))
        return true
      }
      return false
    }

    // ---- Reviews & ReviewOutbox
    if (section === 'reviews') {
      if (rest.length === 1 && method === 'GET') {
        sendJson(res, 200, await this.reviews.list(s.id))
        return true
      }
      if (rest.length === 1 && method === 'PUT') {
        const b = (await readJson()) as unknown as Review
        if (!b || typeof b !== 'object' || b.session !== s.id) {
          sendJson(res, 400, { error: 'review session mismatch' })
          return true
        }
        await this.reviews.put(b)
        this.deps.emit({ type: 'reviews', session: s.id })
        sendJson(res, 200, {})
        return true
      }
      if (rest[1] === 'send' && rest.length === 2 && method === 'POST') {
        const h = (await readJson()) as unknown as Omit<HeldReview, 'at'>
        if (typeof h?.review !== 'string' || !Array.isArray(h.ns)) {
          sendJson(res, 400, { error: 'review id and comment numbers are required' })
          return true
        }
        const r = await this.outbox.send({
          session: s.id,
          review: h.review,
          ns: h.ns.filter((n) => Number.isInteger(n)),
          followUp: h.followUp === true,
          ...(h.now && typeof h.now === 'object' ? { now: h.now } : {}),
          ...(typeof h.note === 'string' && h.note.trim() ? { note: h.note } : {})
        })
        sendJson(res, 200, r)
        return true
      }
      if (rest[1] === 'held' && rest.length === 2 && method === 'GET') {
        sendJson(res, 200, this.outbox.held(s.id))
        return true
      }
      if (rest[1] === 'held' && rest[2] && rest.length === 3 && method === 'DELETE') {
        sendJson(res, 200, { cancelled: await this.outbox.cancel(s.id, decodeURIComponent(rest[2])) })
        return true
      }
      if (rest[1] && rest.length === 2 && method === 'DELETE') {
        await this.reviews.remove(s.id, decodeURIComponent(rest[1]))
        this.deps.emit({ type: 'reviews', session: s.id })
        sendJson(res, 200, {})
        return true
      }
      return false
    }

    return false
  }
}
