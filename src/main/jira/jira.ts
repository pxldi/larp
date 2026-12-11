import { toAdf } from './adf.ts'
import { bodyHtml } from './adf-html.mts'
import type {
  Activity,
  Attachment,
  BoardData,
  Column,
  Comment,
  Issue,
  NewTicket,
  Person,
  Sprint,
  StatusCategory,
  TicketDetails,
  TicketPatch,
  TicketQuery,
  Tracker,
  Upload,
  Uploaded,
  TrackerCapabilities
} from '../../../shared/board'
import type { ConfluencePage } from '../../../shared/jira'
import { htmlText } from '../../../shared/html-text.mts'
import type { JiraTrackerConfig } from '../../../shared/trackers-config.mts'

const POINTS = 'customfield_10016'
const FIELDS = [
  'summary',
  'description',
  'status',
  'priority',
  'issuetype',
  'parent',
  'labels',
  'updated',
  'assignee',
  POINTS
]

/** Jira Cloud (REST v3 and Agile): my tickets on one board, with Confluence of the same site. */
export class JiraTracker implements Tracker {
  readonly kind = 'jira'
  readonly id: string
  readonly name: string
  readonly site: string
  readonly prefixes: string[]
  readonly issueUrl: string
  readonly capabilities: TrackerCapabilities
  private columns: Column[] | null = null
  private boardName = ''
  private accountId: string | null = null
  private icons = new Map<string, string>()

  /** Sprint or backlog, per key from the last board: a ticket keeps its place when its status changes. */
  private inSprint = new Map<string, boolean>()

  private cfg: JiraTrackerConfig
  private token: string

  // Plain fields instead of parameter properties, so node --test can load this file (type stripping only).
  constructor(cfg: JiraTrackerConfig, token: string) {
    this.cfg = cfg
    this.token = token
    this.id = cfg.id
    this.name = cfg.name
    this.site = cfg.site
    this.prefixes = cfg.prefixes
    this.issueUrl = `${cfg.site}/browse/{key}`
    this.capabilities = { confluence: true, attachments: true }
  }

  private auth(): string {
    return `Basic ${Buffer.from(`${this.cfg.email}:${this.token}`).toString('base64')}`
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(this.cfg.site + path, {
      ...init,
      headers: {
        Authorization: this.auth(),
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...init.headers
      },
      signal: AbortSignal.timeout(20_000)
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`Jira ${res.status}: ${body.slice(0, 200)}`)
    }
    return (res.status === 204 ? undefined : await res.json()) as T
  }

  private async loadBoard(): Promise<void> {
    type Conf = { name: string; columnConfig: { columns: { name: string; statuses: { id: string }[] }[] } }
    const conf = await this.req<Conf>(`/rest/agile/1.0/board/${this.cfg.board}/configuration`)
    this.boardName = conf.name
    this.columns = conf.columnConfig.columns
      .filter((c) => c.statuses.length > 0)
      .map((c) => ({ name: c.name, statusIds: c.statuses.map((s) => s.id) }))
  }

  private async activeSprint(): Promise<Sprint | null> {
    type R = { values: { id: number; name: string; startDate?: string; endDate?: string; goal?: string }[] }
    const r = await this.req<R>(`/rest/agile/1.0/board/${this.cfg.board}/sprint?state=active`)
    const s = r.values[0]
    if (!s) return null
    return { id: s.id, name: s.name, startDate: s.startDate ?? null, endDate: s.endDate ?? null, goal: s.goal || null }
  }

  private async me(): Promise<string> {
    if (!this.accountId) this.accountId = (await this.req<{ accountId: string }>('/rest/api/3/myself')).accountId
    return this.accountId
  }

  private async jql(jql: string, inSprint: boolean): Promise<Issue[]> {
    const me = await this.me()
    const issues: Issue[] = []
    let next: string | undefined
    do {
      type R = { issues: RawIssue[]; nextPageToken?: string }
      const r = await this.req<R>('/rest/api/3/search/jql', {
        method: 'POST',
        body: JSON.stringify({
          jql,
          fields: FIELDS,
          expand: 'renderedFields',
          maxResults: 100,
          nextPageToken: next
        })
      })
      issues.push(...r.issues.map((x) => toIssue(x, inSprint, me, this.cfg.site)))
      next = r.nextPageToken
    } while (next)
    return issues
  }

  async snapshot(): Promise<BoardData> {
    if (!this.columns) await this.loadBoard()
    const [sprint, current, backlog, mySubs] = await Promise.all([
      this.activeSprint(),
      this.jql(this.cfg.jql, true),
      this.cfg.backlogJql ? this.jql(this.cfg.backlogJql, false) : Promise.resolve([]),
      // Jira leaves sub-tasks out of sprint queries, so mine are fetched on their own.
      this.project()
        ? this.jql(
            `project = ${this.project()} AND issuetype in subTaskIssueTypes() AND assignee = currentUser() AND (statusCategory != Done OR updated >= -30d) ORDER BY Rank ASC`,
            false
          )
        : Promise.resolve([])
    ])
    const seen = new Set(current.map((i) => i.key))
    const board = [...current, ...backlog.filter((i) => !seen.has(i.key))].filter((i) => !i.subtask)
    const onBoard = new Set(board.map((i) => i.key))

    // My sub-tasks whose parent is not on my board become cards of their own, in the sprint if the parent is.
    const orphans = mySubs.filter((i) => i.parent && !onBoard.has(i.parent.key))
    const orphanParents = [...new Set(orphans.map((i) => i.parent!.key))]
    const [subtasks, parentsInSprint] = await Promise.all([
      onBoard.size ? this.jql(`parent in (${[...onBoard].join(',')}) ORDER BY Rank ASC`, true) : Promise.resolve([]),
      orphanParents.length
        ? this.jql(`key in (${orphanParents.join(',')}) AND sprint in openSprints()`, true)
        : Promise.resolve([])
    ])
    const sprintParents = new Set(parentsInSprint.map((i) => i.key))
    const orphanCards = orphans
      .map((i) => ({ ...i, inSprint: sprintParents.has(i.parent!.key) }))
      .filter((i) => i.inSprint || i.statusCategory !== 'done')

    const issues = [...board, ...orphanCards]
    this.inSprint = new Map([...issues, ...subtasks].map((i) => [i.key, i.inSprint]))
    return {
      site: this.cfg.site,
      boardName: this.boardName,
      columns: this.columns!,
      sprint,
      issues,
      subtasks,
      icons: await this.iconsFor([...issues, ...subtasks]),
      fetchedAt: new Date().toISOString()
    }
  }

  private pages = new Map<string, { at: number; page: ConfluencePage }>()

  /** A Confluence page of this site by its link (…/pages/<id>/… or a /wiki/x/ short link). */
  async confluence(url: string): Promise<ConfluencePage> {
    const u = new URL(url, this.cfg.site)
    if (u.origin !== new URL(this.cfg.site).origin) throw new Error('Not a Confluence link of this site')
    let id = u.pathname.match(/\/pages\/(\d+)/)?.[1] ?? u.searchParams.get('pageId') ?? undefined
    if (!id && u.pathname.startsWith('/wiki/x/')) {
      // Short link: Confluence answers with a redirect to the full page URL.
      const res = await fetch(u, {
        headers: { Authorization: this.auth() },
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000)
      })
      id = (res.headers.get('location') ?? '').match(/\/pages\/(\d+)/)?.[1]
    }
    if (!id) throw new Error('No page in the link')
    const hit = this.pages.get(id)
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.page

    type P = {
      id: string
      title: string
      spaceId: string
      version?: { createdAt?: string; authorId?: string }
      body?: { view?: { value?: string } }
      _links: { base?: string; webui?: string }
    }
    const p = await this.req<P>(`/wiki/api/v2/pages/${id}?body-format=view`)
    type S = { key: string; name: string }
    type U = { displayName: string; avatarUrls?: Record<string, string> }
    const [space, user] = await Promise.all([
      this.req<S>(`/wiki/api/v2/spaces/${p.spaceId}`).catch(() => null),
      p.version?.authorId
        ? this.req<U>(`/rest/api/3/user?accountId=${encodeURIComponent(p.version.authorId)}`).catch(() => null)
        : Promise.resolve(null)
    ])
    const avatarUrl = user?.avatarUrls?.['48x48'] ?? null
    const avatars = await this.inline([avatarUrl])
    const page: ConfluencePage = {
      id: p.id,
      title: p.title,
      space: space ? { key: space.key, name: space.name } : null,
      updated: p.version?.createdAt ?? null,
      author: user ? { name: user.displayName, avatar: (avatarUrl && avatars[avatarUrl]) || null } : null,
      html: await this.confluenceImages(p.body?.view?.value ?? '', p.id),
      url: (p._links.base ?? `${this.cfg.site}/wiki`) + (p._links.webui ?? '')
    }
    this.pages.set(id, { at: Date.now(), page })
    return page
  }

  /** What others did to `key` after `since`: comments and relevant field changes, oldest first. */
  async activity(key: string, summary: string, since: string): Promise<Activity[]> {
    type Author = { accountId: string; displayName: string }
    type R = {
      fields: { comment?: { comments: { author?: Author; created: string; body?: unknown }[] } }
      changelog?: {
        histories: {
          author?: Author
          created: string
          items: { field: string; fromString?: string | null; toString?: string | null }[]
        }[]
      }
    }
    const [me, r] = await Promise.all([
      this.me(),
      this.req<R>(`/rest/api/3/issue/${key}?fields=comment&expand=changelog`)
    ])
    const after = Date.parse(since)
    const others = (a?: Author, at?: string): boolean => !!a && a.accountId !== me && Date.parse(at ?? '') > after
    const out: Activity[] = []
    for (const c of r.fields.comment?.comments ?? [])
      if (others(c.author, c.created))
        out.push({
          key,
          summary,
          who: c.author!.displayName,
          kind: 'comment',
          text: adfText(c.body).slice(0, 280),
          at: c.created
        })
    for (const h of r.changelog?.histories ?? []) {
      if (!others(h.author, h.created)) continue
      for (const it of h.items) {
        const f = it.field.toLowerCase()
        if (f === 'status')
          out.push({
            key,
            summary,
            who: h.author!.displayName,
            kind: 'status',
            text: `${it.fromString ?? '—'} → ${it.toString ?? '—'}`,
            at: h.created
          })
        else if (f === 'assignee')
          out.push({
            key,
            summary,
            who: h.author!.displayName,
            kind: 'assigned',
            text: `assigned to ${it.toString ?? 'nobody'}`,
            at: h.created
          })
        else if (CHANGE_FIELDS[f])
          out.push({
            key,
            summary,
            who: h.author!.displayName,
            kind: 'change',
            text: `${CHANGE_FIELDS[f]} changed`,
            at: h.created
          })
      }
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  }

  async assignable(key: string, query: string): Promise<Person[]> {
    type U = { accountId: string; displayName: string; active?: boolean; avatarUrls?: Record<string, string> }
    const list = (
      await this.req<U[]>(`/rest/api/3/user/assignable/search?issueKey=${key}&query=${encodeURIComponent(query)}&maxResults=20`)
    ).filter((u) => u.active !== false)
    const me = await this.me()
    const avatars = await this.inline(list.map((u) => u.avatarUrls?.['48x48'] ?? null))
    return list.map((u) => {
      const url = u.avatarUrls?.['48x48']
      return { accountId: u.accountId, name: u.displayName, avatar: url ? (avatars[url] ?? null) : null, me: u.accountId === me }
    })
  }

  async assign(key: string, accountId: string | null): Promise<Issue> {
    const id = accountId === 'me' ? await this.me() : accountId
    await this.req(`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', body: JSON.stringify({ accountId: id }) })
    return (await this.issue(key)).issue
  }

  async issue(key: string): Promise<{ issue: Issue; icons: Record<string, string> }> {
    const raw = await this.req<RawIssue>(
      `/rest/api/3/issue/${key}?fields=${FIELDS.filter((f) => f !== 'description').join(',')}`
    )
    const issue = toIssue(raw, false, await this.me(), this.cfg.site)
    return { issue, icons: await this.iconsFor([issue]) }
  }

  /** Asked per ticket when it is opened; the board's searches leave attachments out. */
  async attachments(key: string): Promise<Attachment[]> {
    type R = {
      fields: {
        attachment?: { id: string; filename: string; size: number; mimeType: string }[]
      }
    }
    const r = await this.req<R>(`/rest/api/3/issue/${key}?fields=attachment`)
    return (r.fields.attachment ?? []).map((a) => ({
      id: String(a.id),
      name: a.filename,
      size: a.size,
      type: a.mimeType,
      image: /^image\/(png|jpeg|gif|webp)$/.test(a.mimeType),
      width: null,
      height: null
    }))
  }

  /** The content URL redirects to Atlassian's media host; fetch follows it. */
  async attachment(_key: string, id: string): Promise<{ data: Uint8Array; type: string } | null> {
    if (!/^\d+$/.test(id)) throw new Error('Not an attachment id')
    const res = await fetch(`${this.cfg.site}/rest/api/3/attachment/content/${id}`, {
      headers: { Authorization: this.auth() },
      signal: AbortSignal.timeout(60_000)
    })
    if (!res.ok) throw new Error(`Jira ${res.status}`)
    const data = Buffer.from(await res.arrayBuffer())
    return { data, type: (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0] }
  }

  async addComment(key: string, text: string): Promise<Comment> {
    type R = {
      id: string
      author?: { accountId: string; displayName: string; avatarUrls?: Record<string, string> }
      created: string
      body?: unknown
      renderedBody?: string
    }
    const c = await this.req<R>(`/rest/api/3/issue/${key}/comment?expand=renderedBody`, {
      method: 'POST',
      body: JSON.stringify({ body: toAdf(text, this.cfg.site) })
    })
    const url = c.author?.avatarUrls?.['48x48'] ?? null
    const avatars = await this.inline([url])
    return {
      id: c.id,
      author: c.author?.displayName ?? 'Ich',
      mine: true,
      avatar: (url && avatars[url]) || null,
      created: c.created,
      html: bodyHtml(c.body, c.renderedBody, this.cfg.site) ?? ''
    }
  }

  private subtaskType = new Map<string, string>()

  /** New sub-task under `parentKey`, assigned to me. */
  private async subtaskTypeOf(project: string): Promise<string> {
    let type = this.subtaskType.get(project)
    if (!type) {
      type R = { issueTypes?: { id: string; subtask: boolean }[]; values?: { id: string; subtask: boolean }[] }
      const r = await this.req<R>(`/rest/api/3/issue/createmeta/${project}/issuetypes`)
      type = (r.issueTypes ?? r.values ?? []).find((t) => t.subtask)?.id
      if (!type) throw new Error(`Project ${project} has no sub-task type`)
      this.subtaskType.set(project, type)
    }
    return type
  }

  async createSubtask(parentKey: string, summary: string): Promise<Issue> {
    const project = parentKey.split('-')[0]
    const type = await this.subtaskTypeOf(project)
    const me = await this.me()
    const created = await this.req<{ key: string }>('/rest/api/3/issue', {
      method: 'POST',
      body: JSON.stringify({
        fields: {
          project: { key: project },
          parent: { key: parentKey },
          summary,
          issuetype: { id: type },
          assignee: { accountId: me }
        }
      })
    })
    const raw = await this.req<RawIssue>(
      `/rest/api/3/issue/${created.key}?expand=renderedFields&fields=${FIELDS.join(',')}`
    )
    return toIssue(raw, true, me, this.cfg.site)
  }

  /**
   * Images of a Confluence page as data: URIs (the renderer can't send auth). Attachments go through the
   * REST download, which redirects to Atlassian's media host; small static ones (emoticons) are fetched as is.
   */
  private async confluenceImages(html: string, pageId: string): Promise<string> {
    const tags = [...html.matchAll(/<img\b[^>]*>/g)].slice(0, 40)
    const attr = (tag: string, name: string): string | undefined =>
      tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]?.replace(/&amp;/g, '&')
    let budget = 25_000_000
    const done = await Promise.all(
      tags.map(async ([tag]) => {
        const att =
          attr(tag, 'data-linked-resource-type') === 'attachment' ? attr(tag, 'data-linked-resource-id') : undefined
        const container = attr(tag, 'data-linked-resource-container-id') ?? pageId
        const src = attr(tag, 'src')
        const url = att
          ? `${this.cfg.site}/wiki/rest/api/content/${container}/child/attachment/att${att}/download`
          : src && new URL(src, this.cfg.site).origin === new URL(this.cfg.site).origin
            ? new URL(src, this.cfg.site).href
            : null
        if (!url) return [tag, null] as const
        try {
          const res = await fetch(url, { headers: { Authorization: this.auth() }, signal: AbortSignal.timeout(20_000) })
          const type = (res.headers.get('content-type') ?? '').split(';')[0]
          const buf = Buffer.from(await res.arrayBuffer())
          if (!res.ok || !/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(type) || buf.length > 5_000_000)
            return [tag, null] as const
          budget -= buf.length
          if (budget < 0) return [tag, null] as const
          const alt = (attr(tag, 'alt') ?? '').replace(/"/g, '&quot;')
          const w = attr(tag, 'width')
          const emoticon = /\bemoticon\b/.test(attr(tag, 'class') ?? '')
          return [
            tag,
            `<img src="data:${type};base64,${buf.toString('base64')}" alt="${alt}"${w ? ` width="${w}"` : ''}${emoticon ? ' data-emoticon="1"' : ''}>`
          ] as const
        } catch {
          return [tag, null] as const
        }
      })
    )
    for (const [tag, img] of done) if (img) html = html.replace(tag, img)
    return html
  }

  /** Newest first, as HTML from the ADF body (Jira's rendered HTML where LARP cannot render it). */
  async comments(key: string): Promise<Comment[]> {
    type R = {
      comments: {
        id: string
        author?: { accountId: string; displayName: string; avatarUrls?: Record<string, string> }
        created: string
        body?: unknown
        renderedBody?: string
      }[]
    }
    const [me, r] = await Promise.all([
      this.me(),
      this.req<R>(`/rest/api/3/issue/${key}/comment?expand=renderedBody&orderBy=-created&maxResults=30`)
    ])
    const avatars = await this.inline(r.comments.map((c) => c.author?.avatarUrls?.['48x48'] ?? null))
    return r.comments.map((c) => {
      const url = c.author?.avatarUrls?.['48x48']
      return {
        id: c.id,
        author: c.author?.displayName ?? 'Unknown',
        mine: c.author?.accountId === me,
        avatar: (url && avatars[url]) || null,
        created: c.created,
        html: bodyHtml(c.body, c.renderedBody, this.cfg.site) ?? ''
      }
    })
  }

  /** Jira's type/priority icons and avatars as data: URIs, fetched once per URL. All are public, so no auth is sent. */
  async iconsFor(list: Issue[]): Promise<Record<string, string>> {
    return this.inline(list.flatMap((i) => [i.typeIcon, i.priorityIcon, i.avatar]))
  }

  private async inline(list: (string | null)[]): Promise<Record<string, string>> {
    const urls = new Set(list.filter((u): u is string => !!u))
    await Promise.all(
      [...urls]
        .filter((u) => !this.icons.has(u) && u.startsWith('https://'))
        .map(async (u) => {
          try {
            const res = await fetch(u, { signal: AbortSignal.timeout(10_000) })
            const type = (res.headers.get('content-type') ?? '').split(';')[0]
            const buf = Buffer.from(await res.arrayBuffer())
            if (res.ok && /^image\/(svg\+xml|png|jpeg|gif|webp)$/.test(type) && buf.length < 200_000)
              this.icons.set(u, `data:${type};base64,${buf.toString('base64')}`)
          } catch {
            /* fall back to the built-in icon */
          }
        })
    )
    return Object.fromEntries([...urls].filter((u) => this.icons.has(u)).map((u) => [u, this.icons.get(u)!]))
  }

  /** The project my sub-tasks are searched in; null when neither the query nor the prefixes name one. */
  private project(): string | null {
    return this.cfg.jql.match(/project\s*=\s*"?(\w+)/i)?.[1] ?? this.prefixes[0] ?? null
  }

  async transition(key: string, statusId: string): Promise<Issue> {
    const inSprint = this.inSprint.get(key) ?? true
    type T = { transitions: { id: string; to: { id: string } }[] }
    const { transitions } = await this.req<T>(`/rest/api/3/issue/${key}/transitions`)
    const t = transitions.find((x) => x.to.id === statusId)
    if (!t) throw new Error(`No transition from ${key} to this status`)
    await this.req(`/rest/api/3/issue/${key}/transitions`, {
      method: 'POST',
      body: JSON.stringify({ transition: { id: t.id } })
    })
    const raw = await this.req<RawIssue>(`/rest/api/3/issue/${key}?expand=renderedFields&fields=${FIELDS.join(',')}`)
    return toIssue(raw, inSprint, await this.me(), this.cfg.site)
  }

  async details(key: string): Promise<TicketDetails> {
    type Ref = { key: string; fields?: { summary?: string; status?: { name?: string } } }
    type R = {
      fields: {
        description?: unknown
        attachment?: { filename: string; mimeType: string; size: number; content?: string }[]
        issuelinks?: { type?: { inward?: string; outward?: string }; inwardIssue?: Ref; outwardIssue?: Ref }[]
        subtasks?: Ref[]
      }
      renderedFields?: { description?: string | null }
    }
    const r = await this.req<R>(`/rest/api/3/issue/${key}?fields=description,attachment,issuelinks,subtasks&expand=renderedFields`)
    const f = r.fields
    const browse = (k: string): string => `${this.cfg.site}/browse/${k}`
    return {
      description: htmlText(bodyHtml(f.description, r.renderedFields?.description, this.cfg.site)),
      links: (f.issuelinks ?? []).flatMap((l) => {
        const other = l.outwardIssue ?? l.inwardIssue
        if (!other) return []
        const kind = (l.outwardIssue ? l.type?.outward : l.type?.inward) ?? 'relates to'
        return [{ kind, title: `${other.key} ${other.fields?.summary ?? ''}`.trim(), url: browse(other.key) }]
      }),
      attachments: (f.attachment ?? []).map((a) => ({ name: a.filename, type: a.mimeType, size: a.size, url: a.content ?? null })),
      subtasks: (f.subtasks ?? []).map((s) => ({ key: s.key, summary: s.fields?.summary ?? s.key, status: s.fields?.status?.name ?? '' }))
    }
  }

  /** Any ticket of the board's project, not only mine: JQL with the words, the column's statuses and the assignee. */
  async search(q: TicketQuery): Promise<Issue[] | null> {
    const project = this.project()
    const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    const parts = [
      project ? `project = ${project}` : null,
      q.text?.trim() ? `text ~ "${esc(q.text.trim())}"` : null,
      q.statusIds?.length ? `status in (${q.statusIds.map((s) => (/^\d+$/.test(s) ? s : `"${esc(s)}"`)).join(',')})` : null,
      q.mine ? 'assignee = currentUser()' : null
    ].filter(Boolean)
    type R = { issues: RawIssue[] }
    const r = await this.req<R>('/rest/api/3/search/jql', {
      method: 'POST',
      body: JSON.stringify({ jql: `${parts.join(' AND ')} ORDER BY updated DESC`, fields: FIELDS.filter((f) => f !== 'description'), maxResults: q.limit })
    })
    const me = await this.me()
    return r.issues.map((x) => toIssue(x, this.inSprint.get(x.key) ?? false, me, this.cfg.site))
  }

  /** A new ticket in the board's project; type by name (default Task, or the project's sub-task type under a parent). */
  async create(t: NewTicket): Promise<Issue> {
    const project = t.parent?.split('-')[0] ?? this.project()
    if (!project) throw new Error(`${this.name}: no project to create the ticket in`)
    const issuetype = t.type ? { name: t.type } : t.parent ? { id: await this.subtaskTypeOf(project) } : { name: 'Task' }
    const created = await this.req<{ key: string }>('/rest/api/3/issue', {
      method: 'POST',
      body: JSON.stringify({
        fields: {
          project: { key: project },
          summary: t.title,
          issuetype,
          ...(t.parent ? { parent: { key: t.parent } } : {}),
          ...(t.description ? { description: toAdf(t.description, this.cfg.site) } : {})
        }
      })
    })
    if (t.statusId) return this.transition(created.key, t.statusId)
    return (await this.issue(created.key)).issue
  }

  /** Jira's attachments endpoint: multipart with the file under "file", and its XSRF check turned off. */
  async upload(key: string, f: Upload): Promise<Uploaded> {
    const form = new FormData()
    form.append('file', new Blob([f.data as unknown as BlobPart], { type: f.type }), f.name)
    const res = await fetch(`${this.cfg.site}/rest/api/3/issue/${key}/attachments`, {
      method: 'POST',
      headers: { Authorization: this.auth(), Accept: 'application/json', 'X-Atlassian-Token': 'no-check' },
      body: form,
      signal: AbortSignal.timeout(120_000)
    })
    if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
    const [a] = (await res.json()) as { filename: string; mimeType: string; content?: string }[]
    // A comment from LARP is plain ADF without media nodes, so it links the file; Jira shows it on the ticket.
    return { name: a?.filename ?? f.name, url: a?.content ?? null, image: /^image\//.test(a?.mimeType ?? f.type), embed: null }
  }

  async edit(key: string, p: TicketPatch): Promise<Issue> {
    const fields: Record<string, unknown> = {}
    if (p.title !== undefined) fields.summary = p.title
    if (p.description !== undefined) fields.description = p.description ? toAdf(p.description, this.cfg.site) : null
    if (p.labels !== undefined) fields.labels = p.labels
    if (p.priority !== undefined) fields.priority = p.priority ? { name: p.priority } : null
    await this.req(`/rest/api/3/issue/${key}`, { method: 'PUT', body: JSON.stringify({ fields }) })
    return (await this.issue(key)).issue
  }
}

/** Field changes worth telling me about (Tempo worklogs, rank etc. are noise). */
const CHANGE_FIELDS: Record<string, string> = {
  summary: 'Title',
  description: 'Description',
  priority: 'Priority',
  labels: 'Labels',
  sprint: 'Sprint',
  'fix version': 'Version',
  parent: 'Parent',
  issuetype: 'Type',
  'story points': 'Story Points',
  'story point estimate': 'Story Points'
}

/** Plain text of an Atlassian Document Format body. */
function adfText(node: unknown): string {
  const n = node as {
    type?: string
    text?: string
    attrs?: { url?: string; text?: string }
    content?: unknown[]
  } | null
  if (!n) return ''
  if (n.type === 'text') return n.text ?? ''
  if (n.type === 'inlineCard') return n.attrs?.url ?? ''
  if (n.type === 'mention') return n.attrs?.text ?? ''
  if (n.type === 'hardBreak') return ' '
  const inner = (n.content ?? []).map(adfText).join('')
  return ['paragraph', 'heading', 'listItem', 'codeBlock'].includes(n.type ?? '') ? inner + ' ' : inner
}

interface RawIssue {
  key: string
  fields: {
    summary: string
    status: { id: string; name: string; statusCategory: { key: string } }
    priority?: { name: string; iconUrl?: string } | null
    issuetype: { name: string; subtask?: boolean; iconUrl?: string }
    assignee?: { accountId: string; displayName: string; avatarUrls?: Record<string, string> } | null
    parent?: { key: string; fields?: { summary?: string } } | null
    labels?: string[]
    updated: string
    /** ADF with the v3 API. */
    description?: unknown
    [POINTS]?: number | null
  }
  renderedFields?: { description?: string | null }
}

function toIssue(r: RawIssue, inSprint: boolean, me: string, site: string): Issue {
  const f = r.fields
  return {
    key: r.key,
    summary: f.summary,
    statusId: f.status.id,
    statusName: f.status.name,
    statusCategory: f.status.statusCategory.key as StatusCategory,
    type: f.issuetype.name,
    priority: f.priority?.name ?? null,
    parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary ?? f.parent.key } : null,
    points: f[POINTS] ?? null,
    labels: f.labels ?? [],
    updated: f.updated,
    // From the ADF: Jira's renderedFields read `*` in inline code as bold. Its HTML still supplies the attachment
    // ids of pictures, and stands in for ADF that LARP cannot render.
    descriptionHtml: bodyHtml(f.description, r.renderedFields?.description, site),
    inSprint,
    subtask: f.issuetype.subtask ?? false,
    assignee: f.assignee?.displayName ?? null,
    mine: f.assignee?.accountId === me,
    typeIcon: f.issuetype.iconUrl ?? null,
    priorityIcon: f.priority?.iconUrl ?? null,
    avatar: f.assignee?.avatarUrls?.['48x48'] ?? null
  }
}
