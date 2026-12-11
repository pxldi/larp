// A QUEST board (API v1) as a LARP tracker: one board of one project, its cards and sub-tasks, kept live
// over the WebSocket. No Electron in here: fetch, the socket and image shrinking can be swapped (tests do).
import WebSocket from 'ws'
import type {
  Activity,
  Attachment,
  BoardData,
  Checklist,
  ChecklistItemPatch,
  Comment,
  Issue,
  NewTicket,
  Person,
  QuestProbe,
  SessionLink,
  TicketDetails,
  TicketPatch,
  TicketQuery,
  Tracker,
  Upload,
  Uploaded,
  TrackerCapabilities,
  TrackerCursors
} from '../../../shared/board.ts'
import { cursorFrame, type CursorMessage } from '../../../shared/cursors.mts'
import { needsLogin, OAuthError } from '../../../shared/quest-oauth.mts'
import type * as S from './api.mts'
import { PRIORITIES } from './api.mts'
import { catchUp, EventLog, LiveFeed, type SocketLike } from './events.mts'
import { byOthers, columnsOf, toActivity, toAttachment, toChecklist, toChecklists, toComment, toIssue, type MapContext } from './map.mts'

export interface QuestOptions {
  id: string
  name: string
  /** The web UI's URL ("https://kanban.example.com"); the API is under /api/v1. */
  url: string
  /** The board to show; null takes the first board of the first project. */
  board: number | null
  prefixes: string[]
  /** A personal token, or a source of OAuth access tokens (the browser login). */
  token: string | TokenProvider
  fetch?: typeof fetch
  connect?: (url: string, headers: Record<string, string>) => SocketLike
  /** Makes a cover or avatar small enough for the board cache; null drops it. */
  shrink?: (data: Buffer, type: string) => { data: Buffer; type: string } | null
  /** Where the event cursor survives a restart, so changes made while LARP was closed still notify. */
  cursor?: { load(): Promise<number | null>; save(id: number): Promise<void> }
  log?: (msg: string) => void
}

/** Access tokens that change (OAuth): asked before each request, told when the server refused one. */
export interface TokenProvider {
  token(): Promise<string>
  invalidate(token: string): void
}

const IMAGE = /^image\/(png|jpeg|gif|webp)$/
const MAX_IMAGE = 400_000
/** QUEST takes files up to 25 MB. */
const MAX_FILE = 26_000_000

/** A checklist or item id as QUEST's paths take it; anything else never reaches a URL. */
const num = (id: string): number => {
  const n = Number(id)
  if (!Number.isInteger(n) || n <= 0) throw new Error(`No checklist id ${id}`)
  return n
}

/** GET /projects with a token: who it is and every board it can see (the settings form uses this). */
export async function probe(url: string, token: string | TokenProvider, f: typeof fetch = fetch): Promise<QuestProbe> {
  const api = new Api(url.replace(/\/+$/, ''), token, f)
  const [me, projects] = await Promise.all([api.get<S.Me>('/me'), api.get<S.ProjectWithBoards[]>('/projects')])
  return {
    me: me.name,
    boards: projects.flatMap((p) => p.boards.map((b) => ({ id: b.id, name: b.name, project: p.name, projectKey: p.key })))
  }
}

class Api {
  url: string
  #token: string | TokenProvider
  /** The last token used; the live socket connects with it. */
  #current: string
  #fetch: typeof fetch
  constructor(url: string, token: string | TokenProvider, f: typeof fetch) {
    this.url = url
    this.#token = token
    this.#current = typeof token === 'string' ? token : ''
    this.#fetch = f
  }
  headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.#current}` }
  }
  /** Headers with a current token (an OAuth token is refreshed when it is about to run out). */
  async fresh(): Promise<Record<string, string>> {
    if (typeof this.#token !== 'string') this.#current = await this.#token.token()
    return this.headers()
  }
  /** A request with the token; a refused OAuth token is refreshed and the request tried once more. */
  async send(url: string | URL, init: RequestInit): Promise<Response> {
    const h = await this.fresh()
    const res = await this.#fetch(url, { ...init, headers: { ...h, ...(init.headers as Record<string, string>) } })
    if (res.status !== 401 || typeof this.#token === 'string') return res
    this.#token.invalidate(this.#current)
    const again = await this.fresh()
    return this.#fetch(url, { ...init, headers: { ...again, ...(init.headers as Record<string, string>) } })
  }
  async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await this.send(`${this.url}/api/v1${path}`, {
        method,
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000)
      })
    } catch (e) {
      if (needsLogin(e)) throw new Error('The QUEST login has ended. Open Settings → Boards, remove the board and add it again.')
      if (e instanceof OAuthError) throw e
      throw new Error(`QUEST at ${this.url} not reachable: ${(e as Error).message}`)
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      let msg = text.slice(0, 200)
      try {
        msg = (JSON.parse(text) as S.ApiError).error.message
      } catch {
        /* not an ApiError */
      }
      throw new Error(res.status === 401 ? `QUEST refused the token (${msg})` : `QUEST ${res.status}: ${msg}`)
    }
    return (res.status === 204 ? undefined : await res.json()) as T
  }
  get = <T,>(path: string): Promise<T> => this.req<T>('GET', path)
  /** A file as the raw body with its type, as QUEST takes attachments (at most 25 MB). */
  async upload<T>(path: string, data: Uint8Array, type: string): Promise<T> {
    let res: Response
    try {
      res = await this.send(`${this.url}/api/v1${path}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': type },
        body: data as unknown as BodyInit,
        signal: AbortSignal.timeout(120_000)
      })
    } catch (e) {
      if (needsLogin(e)) throw new Error('The QUEST login has ended. Open Settings → Boards, remove the board and add it again.')
      throw new Error(`QUEST at ${this.url} not reachable: ${(e as Error).message}`)
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      let msg = text.slice(0, 200)
      try {
        msg = (JSON.parse(text) as S.ApiError).error.message
      } catch {
        /* not an ApiError */
      }
      throw new Error(`QUEST ${res.status}: ${msg}`)
    }
    return (await res.json()) as T
  }
  /** Bytes of any file on the server (an attachment), with the token. */
  async file(path: string): Promise<{ data: Buffer; type: string } | null> {
    const res = await this.send(`${this.url}/api/v1${path}`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`QUEST ${res.status}`)
    const data = Buffer.from(await res.arrayBuffer())
    if (data.length > MAX_FILE) return null
    return { data, type: (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0] }
  }
  /** Bytes of an image, with the token when it is on the server, without for other hosts. */
  async image(src: string): Promise<{ data: Buffer; type: string } | null> {
    const u = new URL(src, this.url)
    const own = u.origin === new URL(this.url).origin
    if (!own && u.protocol !== 'https:') return null
    try {
      const init = { signal: AbortSignal.timeout(15_000) }
      const res = own ? await this.send(u, init) : await this.#fetch(u, init)
      const type = (res.headers.get('content-type') ?? '').split(';')[0]
      if (!res.ok || !IMAGE.test(type)) return null
      return { data: Buffer.from(await res.arrayBuffer()), type }
    } catch {
      return null
    }
  }
}

export class QuestTracker implements Tracker {
  readonly kind = 'quest'
  readonly id: string
  readonly name: string
  readonly site: string
  readonly prefixes: string[]
  readonly issueUrl: string
  readonly capabilities: TrackerCapabilities = { confluence: false, checklists: true, archive: true, attachments: true, cursors: true }
  #o: QuestOptions
  #api: Api
  #me: S.Me | null = null
  #board: S.BoardSnapshot | null = null
  #boardId: number | null
  readonly log: EventLog
  #cursorLoaded = false
  /** Image URL -> data: URI, or null when it could not be loaded (not tried again). */
  #images = new Map<string, string | null>()
  #changed: (() => void) | null = null
  #debounce: ReturnType<typeof setTimeout> | null = null
  /** The newest event of this board seen live; a board fetched before it is stale. */
  #newest = 0
  #feed: LiveFeed | null = null
  /** A window shows this board: the feed joins its pointers. */
  #showing = false
  #cursorFns = new Set<(m: CursorMessage | null) => void>()

  readonly cursors: TrackerCursors = {
    show: (on) => {
      this.#showing = on
      this.#join()
    },
    send: (f) => {
      if (this.#showing) this.#feed?.send({ t: 'cursor', ...cursorFrame(f.at, f.drag, f.ts) })
    },
    listen: (fn) => {
      this.#cursorFns.add(fn)
      return () => void this.#cursorFns.delete(fn)
    }
  }

  /** Join the board's pointers while a window shows it. The board id is known only once the first board is resolved. */
  #join(): void {
    this.#feed?.join(this.#showing ? this.#boardId : null)
  }

  constructor(o: QuestOptions) {
    this.#o = o
    this.id = o.id
    this.name = o.name
    this.site = o.url.replace(/\/+$/, '')
    this.prefixes = [...o.prefixes]
    this.issueUrl = `${this.site}/{key}`
    this.#boardId = o.board
    this.#api = new Api(this.site, o.token, o.fetch ?? fetch)
    this.log = new EventLog()
  }

  async #meNow(): Promise<S.Me> {
    this.#me ??= await this.#api.get<S.Me>('/me')
    return this.#me
  }

  async #resolveBoard(): Promise<number> {
    if (this.#boardId != null) return this.#boardId
    const projects = await this.#api.get<S.ProjectWithBoards[]>('/projects')
    const first = projects.find((p) => p.boards.length)?.boards[0]
    if (!first) throw new Error('No board on this QUEST server that the token can see')
    this.#boardId = first.id
    return first.id
  }

  /** An event of the board this tracker shows (or of its project as a whole, like a new member). */
  #ours(e: S.QuestEvent): boolean {
    const b = this.#board
    if (!b) return e.boardId === this.#boardId
    return e.projectKey === b.project.key && (e.boardId === b.board.id || e.boardId === null)
  }

  /** Events since the cursor (persisted across restarts), then the cursor moved past the board just fetched. */
  async #sync(board: S.BoardSnapshot): Promise<void> {
    if (!this.#cursorLoaded) {
      this.#cursorLoaded = true
      const saved = await this.#o.cursor?.load().catch(() => null)
      if (saved != null) this.log.advance(saved)
    }
    const since = this.log.cursor
    if (since != null && since < board.lastEventId) {
      const r = await catchUp(
        (s) => this.#api.get<S.EventsPage>(`/events?since=${s}&project=${encodeURIComponent(board.project.key)}&limit=1000`),
        since
      ).catch((e: Error) => {
        this.#o.log?.(`QUEST ${this.id}: catch-up failed: ${e.message}`)
        return null
      })
      if (r) this.log.add(r.events.filter((e) => this.#ours(e)))
    }
    this.log.advance(board.lastEventId)
    if (this.log.cursor != null) void this.#o.cursor?.save(this.log.cursor).catch(() => {})
  }

  #ctx(me: S.Me, board: S.BoardSnapshot): MapContext {
    return {
      me: me.id,
      columns: board.columns,
      titles: new Map([...board.cards, ...board.subtasks].map((c) => [c.key, c.title])),
      touched: this.log.touched()
    }
  }

  async snapshot(): Promise<BoardData> {
    const [me, id] = await Promise.all([this.#meNow(), this.#resolveBoard()])
    const board = await this.#api.get<S.BoardSnapshot>(`/boards/${id}`)
    this.#board = board
    this.#join()
    if (!this.prefixes.includes(board.project.key)) this.prefixes.push(board.project.key)
    await this.#sync(board)
    const ctx = this.#ctx(me, board)
    const issues = board.cards.map((c) => toIssue(c, ctx))
    const subtasks = board.subtasks.map((c) => toIssue(c, ctx))
    const icons = await this.#inline([...issues, ...subtasks].flatMap((i) => [i.avatar, i.cover ?? null]))
    // An event that came in while this board was on its way: fetch again.
    if (this.#newest > board.lastEventId) this.#poke()
    return {
      site: this.site,
      boardName: `${board.project.name} · ${board.board.name}`,
      columns: columnsOf(board.columns),
      sprint: null,
      issues,
      subtasks,
      icons,
      fetchedAt: new Date().toISOString()
    }
  }

  async #detail(key: string): Promise<{ issue: Issue; icons: Record<string, string> }> {
    return this.#fromDetail(await this.#api.get<S.CardDetail>(`/cards/${key}`))
  }

  async #fromDetail(d: S.CardDetail): Promise<{ issue: Issue; icons: Record<string, string> }> {
    const me = await this.#meNow()
    const board = this.#board
    const ctx: MapContext = {
      me: me.id,
      // A card of another board brings no columns; its status then reads as its category.
      columns: board && board.board.id === d.boardId ? board.columns : [],
      titles: new Map(d.parent ? [[d.parent.key, d.parent.title]] : []),
      touched: this.log.touched()
    }
    const issue = toIssue(d, ctx)
    return { issue, icons: await this.#inline([issue.avatar, issue.cover ?? null]) }
  }

  issue(key: string): Promise<{ issue: Issue; icons: Record<string, string> }> {
    return this.#detail(key)
  }

  async attachments(key: string): Promise<Attachment[]> {
    const d = await this.#api.get<S.CardDetail>(`/cards/${key}`)
    return d.attachments.map((a) => toAttachment(a, d.cover))
  }

  async attachment(_key: string, id: string): Promise<{ data: Uint8Array; type: string } | null> {
    if (!/^\d+$/.test(id)) throw new Error('Not an attachment id')
    return this.#api.file(`/attachments/${id}/content`)
  }

  async transition(key: string, statusId: string): Promise<Issue> {
    const columnId = Number(statusId)
    if (!Number.isInteger(columnId)) throw new Error(`No column ${statusId}`)
    return (await this.#fromDetail(await this.#api.req<S.CardDetail>('POST', `/cards/${key}/move`, { columnId }))).issue
  }

  /** Newest first, like Jira's. */
  async comments(key: string): Promise<Comment[]> {
    const [me, list] = await Promise.all([this.#meNow(), this.#api.get<S.Comment[]>(`/cards/${key}/comments`)])
    const out = list.map((c) => toComment(c, me)).reverse()
    return this.#avatars(out)
  }

  async addComment(key: string, text: string): Promise<Comment> {
    const [me, c] = await Promise.all([this.#meNow(), this.#api.req<S.Comment>('POST', `/cards/${key}/comments`, { body: text })])
    return (await this.#avatars([toComment(c, me)]))[0]
  }

  /** New sub-task under `parentKey`, assigned to me. */
  async createSubtask(parentKey: string, summary: string): Promise<Issue> {
    const me = await this.#meNow()
    const d = await this.#api.req<S.CardDetail>('POST', '/cards', { parentKey, title: summary, assigneeId: me.id })
    return (await this.#fromDetail(d)).issue
  }

  async assignable(key: string, query: string): Promise<Person[]> {
    const [me, members] = await Promise.all([
      this.#meNow(),
      this.#board ? Promise.resolve(this.#board.members) : this.#api.get<S.Person[]>(`/projects/${key.slice(0, key.lastIndexOf('-'))}/members`)
    ])
    const q = query.toLowerCase()
    const hits = members.filter((p) => p.name.toLowerCase().includes(q) || p.username.toLowerCase().includes(q))
    const icons = await this.#inline(hits.map((p) => p.avatarUrl))
    return hits.map((p) => ({ accountId: String(p.id), name: p.name, avatar: (p.avatarUrl && icons[p.avatarUrl]) || null, me: p.id === me.id }))
  }

  async assign(key: string, accountId: string | null): Promise<Issue> {
    const assigneeId = accountId === 'me' ? (await this.#meNow()).id : accountId == null ? null : Number(accountId)
    if (assigneeId !== null && !Number.isInteger(assigneeId)) throw new Error(`No person ${accountId}`)
    return (await this.#fromDetail(await this.#api.req<S.CardDetail>('PATCH', `/cards/${key}`, { assigneeId }))).issue
  }

  /** What others did on the card after `since`, from the events seen live and caught up. */
  async activity(key: string, summary: string, since: string): Promise<Activity[]> {
    const me = await this.#meNow()
    const after = Date.parse(since)
    return this.log
      .forCard(key)
      .filter((e) => Date.parse(e.at) > after && byOthers(e, me))
      .flatMap((e) => toActivity(e, summary))
  }

  async checklists(key: string): Promise<Checklist[]> {
    return toChecklists((await this.#api.get<S.CardDetail>(`/cards/${key}`)).checklists)
  }

  async checkItem(key: string, itemId: string, done: boolean): Promise<Checklist[]> {
    await this.#api.req<S.Checklist>('PATCH', `/checklist-items/${Number(itemId)}`, { done })
    return this.checklists(key)
  }

  async addChecklist(key: string, name: string): Promise<Checklist> {
    return toChecklist(await this.#api.req<S.Checklist>('POST', `/cards/${key}/checklists`, { name } satisfies S.CreateChecklistRequest))
  }

  async renameChecklist(id: string, name: string): Promise<Checklist> {
    return toChecklist(await this.#api.req<S.Checklist>('PATCH', `/checklists/${num(id)}`, { name } satisfies S.UpdateChecklistRequest))
  }

  async removeChecklist(id: string): Promise<void> {
    await this.#api.req('DELETE', `/checklists/${num(id)}`)
  }

  async addItem(listId: string, text: string, position?: number): Promise<Checklist> {
    const body: S.CreateChecklistItemRequest = { text, ...(position !== undefined ? { position } : {}) }
    return toChecklist(await this.#api.req<S.Checklist>('POST', `/checklists/${num(listId)}/items`, body))
  }

  async editItem(itemId: string, p: ChecklistItemPatch): Promise<Checklist> {
    return toChecklist(await this.#api.req<S.Checklist>('PATCH', `/checklist-items/${num(itemId)}`, p satisfies S.UpdateChecklistItemRequest))
  }

  async removeItem(itemId: string): Promise<Checklist> {
    return toChecklist(await this.#api.req<S.Checklist>('DELETE', `/checklist-items/${num(itemId)}`))
  }

  async archive(key: string): Promise<void> {
    await this.#api.req<S.CardDetail>('DELETE', `/cards/${key}`)
  }

  /** QUEST shows the session and its branch on the card. Adding the same link twice is a no-op there. */
  async linkSession(key: string, s: SessionLink): Promise<void> {
    await this.#api.req<S.Link>('POST', `/cards/${key}/links`, { kind: 'session', ref: s.id, title: s.name })
    if (s.branch) await this.#api.req<S.Link>('POST', `/cards/${key}/links`, { kind: 'branch', ref: s.branch })
  }

  async sessionPrompt(key: string): Promise<string> {
    const d = await this.#api.get<S.CardDetail>(`/cards/${key}`)
    const parts = [`Work on the QUEST card ${key}: ${d.title}`, `${this.site}/${key}`]
    if (d.description.trim()) parts.push(d.description.trim())
    const open = d.checklists.flatMap((l) => l.items.filter((i) => !i.done).map((i) => `- [ ] ${i.text}`))
    if (open.length) parts.push(`Open checklist items:\n${open.join('\n')}`)
    return parts.join('\n\n')
  }

  async details(key: string): Promise<TicketDetails> {
    const d = await this.#api.get<S.CardDetail>(`/cards/${key}`)
    const cols = this.#board?.board.id === d.boardId ? this.#board.columns : []
    const status = (c: S.Card): string => cols.find((x) => x.id === c.columnId)?.name ?? c.category
    return {
      description: d.description,
      links: d.links.map((l) => ({ kind: l.kind, title: l.title ?? l.ref, url: l.url ?? (l.kind === 'url' ? l.ref : null) })),
      attachments: d.attachments.map((a) => ({ name: a.name, type: a.contentType, size: a.size, url: new URL(a.url, `${this.site}/`).href })),
      subtasks: d.children.map((c) => ({ key: c.key, summary: c.title, status: status(c) })),
      checklists: toChecklists(d.checklists)
    }
  }

  /** QUEST's search needs words; a column or "mine" alone is answered from the board, which holds every card. */
  async search(q: TicketQuery): Promise<Issue[] | null> {
    if (!q.text?.trim()) return null
    const [me, id] = await Promise.all([this.#meNow(), this.#resolveBoard()])
    const project = this.#board?.project.key ?? this.prefixes[0]
    const r = await this.#api.get<S.SearchResult>(`/search?q=${encodeURIComponent(q.text.trim())}${project ? `&project=${encodeURIComponent(project)}` : ''}`)
    const board = this.#board
    const ctx: MapContext = {
      me: me.id,
      columns: board && board.board.id === id ? board.columns : [],
      titles: new Map(board ? [...board.cards, ...board.subtasks].map((c) => [c.key, c.title]) : []),
      touched: this.log.touched()
    }
    return r.cards
      .filter((c) => !c.archived && !c.trashed)
      .filter((c) => !q.statusIds?.length || q.statusIds.includes(String(c.columnId)))
      .filter((c) => !q.mine || c.assignee?.id === me.id)
      .slice(0, q.limit)
      .map((c) => toIssue(c, ctx))
  }

  /** QUEST cards have no type; `parent` makes a sub-task. Without a column the card goes to the board's first. */
  async create(t: NewTicket): Promise<Issue> {
    const columnId = t.statusId ? Number(t.statusId) : undefined
    if (columnId !== undefined && !Number.isInteger(columnId)) throw new Error(`No column ${t.statusId}`)
    const body: S.CreateCardRequest = {
      ...(t.parent ? { parentKey: t.parent } : { boardId: await this.#resolveBoard() }),
      ...(columnId !== undefined ? { columnId } : {}),
      title: t.title,
      ...(t.description ? { description: t.description } : {})
    }
    return (await this.#fromDetail(await this.#api.req<S.CardDetail>('POST', '/cards', body))).issue
  }

  async edit(key: string, p: TicketPatch): Promise<Issue> {
    const body: S.UpdateCardRequest = {}
    if (p.title !== undefined) body.title = p.title
    if (p.description !== undefined) body.description = p.description
    if (p.labels !== undefined) body.labels = p.labels
    if (p.priority !== undefined) {
      const v = p.priority?.toLowerCase() ?? null
      if (v !== null && !PRIORITIES.includes(v as S.Priority)) throw new Error(`priority: one of ${PRIORITIES.join(', ')}, or null`)
      body.priority = v as S.Priority | null
    }
    return (await this.#fromDetail(await this.#api.req<S.CardDetail>('PATCH', `/cards/${key}`, body))).issue
  }

  async upload(key: string, f: Upload): Promise<Uploaded> {
    if (f.data.length > MAX_FILE) throw new Error(`${f.name} is larger than QUEST takes (25 MB)`)
    const a = await this.#api.upload<S.Attachment>(`/cards/${key}/attachments?name=${encodeURIComponent(f.name)}`, f.data, f.type)
    const url = new URL(a.url, `${this.site}/`).href
    // The ticket view loads a picture that is an attachment of the card through its own login.
    return { name: a.name, url, image: a.image, embed: a.image ? `![${a.name.replace(/[[\]]/g, '')}](${a.url})` : null }
  }

  watch(changed: () => void): () => void {
    this.#changed = changed
    const connect =
      this.#o.connect ?? ((url: string, headers: Record<string, string>): SocketLike => new WebSocket(url, { headers }) as unknown as SocketLike)
    const feed = new LiveFeed({
      connect: (since) => connect(`${this.site.replace(/^http/, 'ws')}/api/v1/live${since != null ? `?since=${since}` : ''}`, this.#api.headers()),
      cursor: () => this.log.cursor,
      onHello: (me) => {
        this.#me = me
      },
      onEvent: (e) => {
        if (!this.#ours(e)) return
        this.log.add([e])
        this.#newest = Math.max(this.#newest, e.id)
        this.#poke()
      },
      onCursor: (m) => {
        if (m.boardId === this.#boardId) for (const fn of this.#cursorFns) fn(m)
      },
      onDown: () => {
        for (const fn of this.#cursorFns) fn(null)
      },
      log: this.#o.log
    })
    this.#feed = feed
    this.#join()
    feed.start()
    return () => {
      this.#feed = null
      feed.stop()
      if (this.#debounce) clearTimeout(this.#debounce)
      this.#changed = null
    }
  }

  /** Ask for a new board soon; a burst of events (a drag, a bulk edit) becomes one fetch. */
  #poke(): void {
    if (!this.#changed || this.#debounce) return
    this.#debounce = setTimeout(() => {
      this.#debounce = null
      this.#changed?.()
    }, 300)
  }

  async #avatars(list: Comment[]): Promise<Comment[]> {
    const icons = await this.#inline(list.map((c) => c.avatar))
    return list.map((c) => ({ ...c, avatar: (c.avatar && icons[c.avatar]) || null }))
  }

  /** Images as data: URIs (the renderer loads nothing else), each fetched once. */
  async #inline(list: (string | null)[]): Promise<Record<string, string>> {
    const urls = [...new Set(list.filter((u): u is string => !!u))]
    await Promise.all(
      urls
        .filter((u) => !this.#images.has(u))
        .map(async (u) => {
          const raw = await this.#api.image(u)
          const img = raw && this.#o.shrink ? this.#o.shrink(raw.data, raw.type) : raw
          this.#images.set(u, img && img.data.length <= MAX_IMAGE ? `data:${img.type};base64,${img.data.toString('base64')}` : null)
        })
    )
    return Object.fromEntries(urls.flatMap((u) => (this.#images.get(u) ? [[u, this.#images.get(u)!]] : [])))
  }
}
