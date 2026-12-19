// Daemon HTTP route handlers for session files, media and VCS diffs.
// Keeps daemon.mts clean while giving both local and remote clients identical security checks.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DaemonEvent, Session, TranscriptItem } from '../shared/protocol.ts'
import type { RangePick } from '../shared/files.mts'
import { adapterOf, findRepo, hgWorktree, isNode, rangeChanges, type Repo, resolveRange, revisions } from '../shared/vcs.mts'
import { absolutePath, changes, locate, Mentions, readRef, Trees, type Where } from './files.mts'
import { InlineImages } from './inline-images.mts'
import { mediaMimeForPath, streamMediaFile } from './media.mts'
import { checkRoot, repoChoices } from './repo-choices.mts'
import { STATE } from './state.mts'
import { light } from './transcript-pages.mts'

export interface SessionWorkspaceDeps {
  getSession: (id: string) => Session | undefined
  say: (id: string, text: string) => Promise<void>
  emit: (e: DaemonEvent) => void
  stateDir?: string
}

export class SessionWorkspace {
  readonly mentions = new Mentions()
  readonly trees = new Trees()
  readonly inline = new InlineImages()
  private readonly deps: SessionWorkspaceDeps

  constructor(deps: SessionWorkspaceDeps) {
    this.deps = deps
  }

  async start(): Promise<void> {}

  stop(): void {}

  noteMentions(s: Session, items: { k: string; text?: unknown; args?: unknown }[]): void {
    if (!Array.isArray(items) || !items.length) return
    const bases = [...new Set([s.cwd, s.worktree?.path, s.dir].filter((d): d is string => !!d))]
    for (const it of items) this.mentions.note(s.id, it, bases, homedir())
  }

  /** Items for a page client: the files they name may be fetched from then on, and so may the pictures inside them. */
  pageItems(s: Session, items: TranscriptItem[]): TranscriptItem[] {
    this.noteMentions(s, items)
    for (const it of items) {
      if (it.k !== 'user') continue
      for (const u of it.images ?? []) if (u.startsWith('file://')) this.mentions.allow(s.id, absolutePath(u, s.dir, homedir()))
    }
    return light(items, (url) => this.inline.keep(s.id, url))
  }

  forget(id: string): void {
    this.mentions.forget(id)
    this.trees.forget(id)
    this.inline.forget(id)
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
   * Handle `/sessions/:id/{media,files,vcs}` routes.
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
      if (InlineImages.is(ref)) {
        const picture = this.inline.get(s.id, ref)
        if (!picture) sendJson(res, 404, { error: 'this picture is no longer loaded' })
        else {
          res.writeHead(200, { 'content-type': picture.mime, 'content-length': picture.bytes.length, 'cache-control': 'private, max-age=604800, immutable' })
          res.end(method === 'HEAD' ? undefined : picture.bytes)
        }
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
      return false
    }

    return false
  }
}
