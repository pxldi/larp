// A pretend QUEST (OAuth, API v1, MCP) and a pretend Jira Cloud on localhost, for the tests and for
// recording the onboarding. Every name in here is made up. The authorize page approves at once and redirects,
// so "the browser" can be a plain fetch that follows redirects.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const read = async (req: IncomingMessage): Promise<string> => {
  let raw = ''
  for await (const c of req) raw += c
  return raw
}
const json = (res: ServerResponse, code: number, body: unknown): void => {
  res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
}

export interface FakeQuest {
  url: string
  server: Server
  /** Every write to the API: method, path, body, and the Authorization header it came with. */
  writes: { method: string; path: string; body: unknown; auth: string }[]
  /** Refresh grants done, and how often a replaced refresh token came back (would end the connection). */
  stats: { refreshes: number; reused: number; registered: number }
  /** Make every access token expire now. */
  expireAll(): void
  close(): Promise<void>
}

const ME = { id: 1, username: 'robin', name: 'Robin Example', email: null, avatarUrl: null }
const PROJECTS = [
  { id: 1, key: 'GARDEN', name: 'Garden Shed', description: '', createdAt: '2026-11-01T09:00:00.000Z', boards: [{ id: 3, projectKey: 'GARDEN', name: 'Main', position: 0 }] },
  { id: 2, key: 'KITE', name: 'Kite Club', description: '', createdAt: '2026-11-02T09:00:00.000Z', boards: [{ id: 5, projectKey: 'KITE', name: 'Season', position: 0 }] }
]

type Card = Record<string, unknown> & { key: string; boardId: number; columnId: number; parentKey: string | null; title: string; description: string }
const CATS = ['todo', 'doing', 'done']
const columnsOf = (boardId: number) => [
  { id: 10, boardId, name: 'To do', category: 'todo', position: 0 },
  { id: 11, boardId, name: 'Doing', category: 'doing', position: 1 },
  { id: 12, boardId, name: 'Done', category: 'done', position: 2 }
]

/** Each server's own cards, so writes in one test never show in another. */
function cardStore(): Map<string, Card> {
  const cards = new Map<string, Card>()
  const titles = ['Oil the hinges', 'Sort the seed tins', 'Fix the rain gauge', 'Paint the door', 'Label the shelves']
  for (const p of PROJECTS)
    titles.forEach((title, i) => {
      const c = newCard(p.key, p.boards[0].id, i + 1, title, 10 + (i % 3))
      c.priority = i === 0 ? 'high' : null
      c.assignee = i % 2 ? ME : null
      cards.set(c.key, c)
    })
  return cards
}

function newCard(projectKey: string, boardId: number, n: number, title: string, columnId: number): Card {
  return {
    key: `${projectKey}-${n}`,
    number: n,
    projectKey,
    boardId,
    columnId,
    category: CATS[columnId - 10] ?? 'todo',
    position: n - 1,
    title,
    description: '',
    priority: null,
    labels: [],
    assignee: null,
    due: null,
    parentKey: null,
    subtasks: { total: 0, done: 0 },
    checklist: { total: 0, done: 0 },
    commentCount: 0,
    attachmentCount: 0,
    cover: null,
    links: [],
    createdBy: ME,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    archived: false,
    trashed: false
  }
}

type Item = { id: number; checklistId: number; text: string; done: boolean; position: number }
type List = { id: number; cardKey: string; name: string; position: number; items: Item[] }

/**
 * Each server's own checklists, ids counted over the whole server as QUEST does: GARDEN-2 has "Steps" (list 1,
 * items 101-105) and "Checks" (list 2, items 106-107), KITE-2 has "Steps" (list 3, items 108-109).
 */
function listStore(cards: Map<string, Card>) {
  const lists = new Map<number, List>()
  let nextList = 1
  let nextItem = 101
  const ofCard = (key: string) => [...lists.values()].filter((l) => l.cardKey === key).sort((a, b) => a.position - b.position)
  /** The card's count over all its lists, as QUEST keeps it on the card. */
  const count = (key: string) => {
    const c = cards.get(key)
    const items = ofCard(key).flatMap((l) => l.items)
    if (c) c.checklist = { total: items.length, done: items.filter((i) => i.done).length }
  }
  const order = (l: List) => l.items.forEach((i, n) => (i.position = n))
  const make = (key: string, name: string): List => {
    const l = { id: nextList++, cardKey: key, name, position: ofCard(key).length, items: [] }
    lists.set(l.id, l)
    return l
  }
  const addItem = (l: List, text: string, done = false, at?: number): List => {
    const i = { id: nextItem++, checklistId: l.id, text, done, position: 0 }
    l.items.splice(at === undefined ? l.items.length : Math.max(0, Math.min(at, l.items.length)), 0, i)
    order(l)
    count(l.cardKey)
    return l
  }
  const steps = make('GARDEN-2', 'Steps')
  for (const [t, d] of [['Empty the tins', true], ['Wipe the shelf', true], ['Sort by sowing month', false], ['Write new labels', false], ['Put the tins back', false]] as const) addItem(steps, t, d)
  const checks = make('GARDEN-2', 'Checks')
  for (const t of ['No damp seeds', 'Lids shut']) addItem(checks, t)
  const kite = make('KITE-2', 'Steps')
  for (const t of ['Count the spools', 'Order new line']) addItem(kite, t)
  const itemOf = (id: number) => [...lists.values()].flatMap((l) => l.items.map((i) => ({ l, i }))).find((x) => x.i.id === id)
  return { lists, ofCard, count, order, make, addItem, itemOf }
}

function snapshot(boardId: number, cards: Map<string, Card>): unknown {
  const p = PROJECTS.find((x) => x.boards.some((b) => b.id === boardId)) ?? PROJECTS[0]
  const board = p.boards[0]
  const all = [...cards.values()].filter((c) => c.boardId === board.id && !c.archived)
  const { boards: _b, ...project } = p
  return {
    project,
    board,
    columns: columnsOf(board.id),
    cards: all.filter((c) => !c.parentKey),
    subtasks: all.filter((c) => c.parentKey),
    members: [ME],
    labels: [],
    lastEventId: 1,
    fetchedAt: new Date().toISOString()
  }
}

export async function fakeQuest(o: { accessSeconds?: number; port?: number } = {}): Promise<FakeQuest> {
  const clients = new Set<string>()
  const codes = new Map<string, { client: string; redirect: string; challenge: string }>()
  const access = new Map<string, number>()
  /** refresh token -> client; replaced ones are remembered to catch reuse. */
  const refresh = new Map<string, string>()
  const replaced = new Set<string>()
  const stats = { refreshes: 0, reused: 0, registered: 0 }
  const cards = cardStore()
  const lists = listStore(cards)
  const comments = new Map<string, Record<string, unknown>[]>()
  const writes: FakeQuest['writes'] = []
  let commentId = 1
  const detail = (c: Card) => ({
    ...c,
    parent: c.parentKey ? { key: c.parentKey, title: cards.get(c.parentKey)?.title ?? '', category: 'todo' } : null,
    children: [...cards.values()].filter((x) => x.parentKey === c.key),
    attachments: [],
    checklists: lists.ofCard(c.key),
    followers: [ME],
    following: true
  })
  const accessSeconds = o.accessSeconds ?? 3600
  const pair = (client: string): Record<string, unknown> => {
    const a = `sna_${randomBytes(12).toString('hex')}`
    const r = `snr_${randomBytes(12).toString('hex')}`
    access.set(a, Date.now() + accessSeconds * 1000)
    refresh.set(r, client)
    return { access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: accessSeconds }
  }
  const authed = (req: IncomingMessage): boolean => {
    const t = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    if (t.startsWith('sn_')) return t === 'sn_personal_example'
    return (access.get(t) ?? 0) > Date.now()
  }
  const server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const p = u.pathname
    if (p === '/oauth/register' && req.method === 'POST') {
      const b = JSON.parse(await read(req)) as { redirect_uris: string[] }
      const id = `snc_${randomBytes(6).toString('hex')}`
      clients.add(id)
      stats.registered++
      return json(res, 201, { client_id: id, redirect_uris: b.redirect_uris, token_endpoint_auth_method: 'none' })
    }
    if (p === '/oauth/authorize') {
      const client = u.searchParams.get('client_id') ?? ''
      const redirect = u.searchParams.get('redirect_uri') ?? ''
      if (!clients.has(client) || !/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(redirect)) return json(res, 400, { error: 'invalid_request' })
      const code = randomBytes(8).toString('hex')
      codes.set(code, { client, redirect, challenge: u.searchParams.get('code_challenge') ?? '' })
      const to = new URL(redirect)
      to.searchParams.set('code', code)
      to.searchParams.set('state', u.searchParams.get('state') ?? '')
      res.writeHead(302, { Location: to.href }).end()
      return
    }
    if (p === '/oauth/token' && req.method === 'POST') {
      const f = new URLSearchParams(await read(req))
      const client = f.get('client_id') ?? ''
      if (!clients.has(client)) return json(res, 401, { error: 'invalid_client', error_description: 'Unknown client' })
      if (f.get('grant_type') === 'authorization_code') {
        const c = codes.get(f.get('code') ?? '')
        codes.delete(f.get('code') ?? '')
        const verifier = f.get('code_verifier') ?? ''
        if (!c || c.client !== client || c.redirect !== f.get('redirect_uri') || createHash('sha256').update(verifier).digest('base64url') !== c.challenge)
          return json(res, 400, { error: 'invalid_grant', error_description: 'Unknown or used code' })
        return json(res, 200, pair(client))
      }
      const r = f.get('refresh_token') ?? ''
      if (refresh.get(r) !== client) {
        if (replaced.has(r)) stats.reused++
        return json(res, 400, { error: 'invalid_grant', error_description: 'Unknown, expired or revoked refresh token' })
      }
      refresh.delete(r)
      replaced.add(r)
      stats.refreshes++
      return json(res, 200, pair(client))
    }
    if (p === '/oauth/revoke') {
      const f = new URLSearchParams(await read(req))
      refresh.delete(f.get('token') ?? '')
      return json(res, 200, {})
    }
    if (p.startsWith('/api/v1/') || p === '/mcp') {
      if (!authed(req)) return json(res, 401, { error: { code: 'unauthorized', message: 'Token missing or expired' } })
      if (p === '/api/v1/me') return json(res, 200, { ...ME, via: 'larp' })
      if (p === '/api/v1/projects') return json(res, 200, PROJECTS)
      const m = p.match(/^\/api\/v1\/boards\/(\d+)$/)
      if (m) return json(res, 200, snapshot(Number(m[1]), cards))
      if (p.startsWith('/api/v1/events')) return json(res, 200, { events: [], next: null })
      if (/^\/api\/v1\/cards\/[A-Z0-9]+-\d+\/attachments$/.test(p) && req.method === 'POST') {
        const chunks: Buffer[] = []
        for await (const ch of req) chunks.push(ch as Buffer)
        const data = Buffer.concat(chunks)
        const key = p.split('/')[4]
        const name = u.searchParams.get('name') ?? 'file'
        const type = String(req.headers['content-type'] ?? 'application/octet-stream')
        writes.push({ method: 'POST', path: p, body: { name, type, size: data.length, data: data.toString('base64') }, auth: req.headers.authorization ?? '' })
        const id = 500 + writes.length
        return json(res, 201, { id, cardKey: key, name, contentType: type, size: data.length, width: null, height: null, image: type.startsWith('image/'), url: `/api/v1/attachments/${id}/content`, createdBy: ME, via: 'larp', createdAt: new Date().toISOString() })
      }
      const body = req.method === 'GET' || p === '/mcp' ? null : await read(req).then((t) => (t ? JSON.parse(t) : {}))
      if (req.method !== 'GET' && p !== '/mcp') writes.push({ method: req.method ?? '', path: p, body, auth: req.headers.authorization ?? '' })
      const b = (body ?? {}) as Record<string, unknown>
      if (p === '/api/v1/search') {
        const q = (u.searchParams.get('q') ?? '').toLowerCase()
        const proj = u.searchParams.get('project')
        return json(res, 200, { cards: [...cards.values()].filter((c) => (!proj || c.projectKey === proj) && (c.key.toLowerCase() === q || `${c.title} ${c.description}`.toLowerCase().includes(q))) })
      }
      if (p === '/api/v1/cards' && req.method === 'POST') {
        const parent = typeof b.parentKey === 'string' ? cards.get(b.parentKey) : undefined
        const boardId = parent?.boardId ?? Number(b.boardId)
        const proj = PROJECTS.find((x) => x.boards.some((y) => y.id === boardId))
        if (!proj || !b.title) return json(res, 400, { error: { code: 'bad_request', message: 'boardId and title' } })
        const n = [...cards.values()].filter((c) => c.projectKey === proj.key).length + 1
        const c = newCard(proj.key, boardId, n, String(b.title), typeof b.columnId === 'number' ? b.columnId : 10)
        c.description = typeof b.description === 'string' ? b.description : ''
        c.parentKey = parent?.key ?? null
        cards.set(c.key, c)
        return json(res, 201, detail(c))
      }
      const cm = p.match(/^\/api\/v1\/cards\/([A-Z][A-Z0-9]+-\d+)(\/[a-z]+)?$/)
      if (cm) {
        const c = cards.get(cm[1])
        if (!c) return json(res, 404, { error: { code: 'not_found', message: `No card ${cm[1]}` } })
        const sub = cm[2] ?? ''
        if (!sub && req.method === 'GET') return json(res, 200, detail(c))
        if (!sub && req.method === 'PATCH') {
          for (const k of ['title', 'description', 'priority', 'labels'] as const) if (k in b) c[k] = b[k] as never
          if ('assigneeId' in b) c.assignee = b.assigneeId === ME.id ? ME : null
          c.updatedAt = new Date().toISOString()
          return json(res, 200, detail(c))
        }
        if (sub === '/move' && req.method === 'POST') {
          const col = columnsOf(c.boardId).find((x) => x.id === b.columnId || x.category === b.category)
          if (!col) return json(res, 400, { error: { code: 'bad_request', message: 'No such column on the card\'s board' } })
          c.columnId = col.id
          c.category = col.category
          return json(res, 200, detail(c))
        }
        if (sub === '/checklists' && req.method === 'POST') {
          if (typeof b.name !== 'string' || !b.name.trim()) return json(res, 400, { error: { code: 'bad_request', message: 'name' } })
          return json(res, 201, lists.make(c.key, b.name.trim()))
        }
        if (sub === '/comments' && req.method === 'GET') return json(res, 200, comments.get(c.key) ?? [])
        if (sub === '/comments' && req.method === 'POST') {
          const now = new Date().toISOString()
          const x = { id: commentId++, cardKey: c.key, body: String(b.body ?? ''), author: ME, via: 'larp', createdAt: now, updatedAt: now }
          comments.set(c.key, [...(comments.get(c.key) ?? []), x])
          return json(res, 201, x)
        }
      }
      const lm = p.match(/^\/api\/v1\/checklists\/(\d+)(\/items)?$/)
      if (lm) {
        const l = lists.lists.get(Number(lm[1]))
        if (!l) return json(res, 404, { error: { code: 'not_found', message: `No checklist ${lm[1]}` } })
        if (lm[2] && req.method === 'POST') {
          if (typeof b.text !== 'string' || !b.text.trim()) return json(res, 400, { error: { code: 'bad_request', message: 'text' } })
          return json(res, 201, lists.addItem(l, b.text.trim(), b.done === true, typeof b.position === 'number' ? b.position : undefined))
        }
        if (!lm[2] && req.method === 'PATCH') {
          if (typeof b.name === 'string') l.name = b.name
          return json(res, 200, l)
        }
        if (!lm[2] && req.method === 'DELETE') {
          lists.lists.delete(l.id)
          lists.count(l.cardKey)
          return void res.writeHead(204).end()
        }
      }
      const im = p.match(/^\/api\/v1\/checklist-items\/(\d+)$/)
      if (im) {
        const hit = lists.itemOf(Number(im[1]))
        if (!hit) return json(res, 404, { error: { code: 'not_found', message: `No checklist item ${im[1]}` } })
        const { l, i } = hit
        if (req.method === 'PATCH') {
          if (typeof b.text === 'string') i.text = b.text
          if (typeof b.done === 'boolean') i.done = b.done
          if (typeof b.position === 'number') {
            l.items.splice(l.items.indexOf(i), 1)
            l.items.splice(Math.max(0, Math.min(b.position, l.items.length)), 0, i)
            lists.order(l)
          }
          lists.count(l.cardKey)
          return json(res, 200, l)
        }
        if (req.method === 'DELETE') {
          l.items.splice(l.items.indexOf(i), 1)
          lists.order(l)
          lists.count(l.cardKey)
          return json(res, 200, l)
        }
      }
      if (p.startsWith('/api/v1/events')) return json(res, 200, { events: [], next: null })
      if (p === '/mcp' && req.method === 'POST') {
        const msg = JSON.parse(await read(req)) as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } }
        if (msg.id === undefined) return void res.writeHead(202).end()
        if (msg.method === 'tools/list')
          return json(res, 200, {
            jsonrpc: '2.0',
            id: msg.id,
            result: { tools: [{ name: 'card', description: 'One card by key', inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } }] }
          })
        if (msg.method === 'tools/call')
          return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `${String(msg.params?.arguments?.key)}: Oil the hinges` }] } })
        return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} })
      }
      return json(res, 404, { error: { code: 'not_found', message: 'Not found' } })
    }
    json(res, 404, {})
  })
  await new Promise<void>((ok) => server.listen(o.port ?? 0, '127.0.0.1', () => ok()))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    server,
    writes,
    stats,
    expireAll: () => {
      for (const k of access.keys()) access.set(k, 0)
    },
    close: () =>
      new Promise((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      })
  }
}

const JIRA_STATUS: Record<string, { id: string; name: string; statusCategory: { key: string } }> = {
  '1': { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
  '3': { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
  '5': { id: '5', name: 'Done', statusCategory: { key: 'done' } }
}

export interface FakeJira {
  url: string
  /** Writes (method, path, body) and the JQL of every search. */
  writes: { method: string; path: string; body: unknown }[]
  jql: string[]
  close: () => Promise<void>
}

/** Jira Cloud's endpoints the setup and the ticket tools use: who am I, the boards, and issues of ORBIT. Token `jira-example-token`. */
export async function fakeJira(o: { port?: number } = {}): Promise<FakeJira> {
  type JIssue = { key: string; summary: string; status: string; type: string; description: unknown; labels: string[]; priority: string | null; parent: string | null; comments: { id: string; body: unknown; created: string }[] }
  const issues = new Map<string, JIssue>([
    ['ORBIT-1', { key: 'ORBIT-1', summary: 'Chart the comet', status: '1', type: 'Task', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Plot its path.' }] }] }, labels: [], priority: 'Medium', parent: null, comments: [] }]
  ])
  const writes: FakeJira['writes'] = []
  const jql: string[] = []
  const raw = (i: JIssue) => ({
    key: i.key,
    fields: {
      summary: i.summary,
      status: JIRA_STATUS[i.status],
      issuetype: { name: i.type, subtask: i.type === 'Sub-task' },
      priority: i.priority ? { name: i.priority } : null,
      assignee: null,
      parent: i.parent ? { key: i.parent, fields: { summary: issues.get(i.parent)?.summary } } : null,
      labels: i.labels,
      updated: '2026-12-01T10:00:00.000+0000',
      description: i.description,
      attachment: [{ id: '77', filename: 'orbit.png', size: 12, mimeType: 'image/png', content: 'https://jira.example.com/rest/api/3/attachment/content/77' }],
      issuelinks: [],
      subtasks: [...issues.values()].filter((x) => x.parent === i.key).map((x) => ({ key: x.key, fields: { summary: x.summary, status: JIRA_STATUS[x.status] } }))
    }
  })
  const server = createServer(async (req, res) => {
    const want = `Basic ${Buffer.from('robin@example.com:jira-example-token').toString('base64')}`
    if (req.headers.authorization !== want) return json(res, 401, { errorMessages: ['Client must be authenticated to access this resource.'] })
    const p = new URL(req.url ?? '/', 'http://x').pathname
    if (/^\/rest\/api\/3\/issue\/ORBIT-\d+\/attachments$/.test(p) && req.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const ch of req) chunks.push(ch as Buffer)
      const form = Buffer.concat(chunks).toString('latin1')
      const filename = form.match(/filename="([^"]+)"/)?.[1] ?? ''
      writes.push({ method: 'POST', path: p, body: { token: req.headers['x-atlassian-token'], type: String(req.headers['content-type']).split(';')[0], filename, bytes: form.length } })
      if (req.headers['x-atlassian-token'] !== 'no-check') return json(res, 403, { errorMessages: ['XSRF check failed'] })
      return json(res, 200, [{ id: '88', filename, size: 3, mimeType: 'image/png', content: 'https://jira.example.com/rest/api/3/attachment/content/88' }])
    }
    const body = req.method === 'GET' ? null : await read(req).then((t) => (t ? JSON.parse(t) : {}))
    if (req.method !== 'GET' && p !== '/rest/api/3/search/jql') writes.push({ method: req.method ?? '', path: p, body })
    const b = (body ?? {}) as Record<string, any>
    if (p === '/rest/api/3/search/jql') {
      jql.push(String(b.jql))
      return json(res, 200, { issues: [...issues.values()].map(raw) })
    }
    if (p === '/rest/api/3/issue' && req.method === 'POST') {
      const key = `ORBIT-${issues.size + 1}`
      const f = b.fields ?? {}
      issues.set(key, { key, summary: f.summary, status: '1', type: f.issuetype?.name ?? 'Sub-task', description: f.description ?? null, labels: [], priority: null, parent: f.parent?.key ?? null, comments: [] })
      return json(res, 201, { key })
    }
    if (p === '/rest/api/3/issue/createmeta/ORBIT/issuetypes') return json(res, 200, { issueTypes: [{ id: '10001', subtask: false }, { id: '10003', subtask: true }] })
    const im = p.match(/^\/rest\/api\/3\/issue\/(ORBIT-\d+)(\/[a-z]+)?$/)
    const i = im ? issues.get(im[1]) : undefined
    if (im && !i) return json(res, 404, { errorMessages: ['Issue does not exist'] })
    if (i && !im![2] && req.method === 'GET') return json(res, 200, raw(i))
    if (i && !im![2] && req.method === 'PUT') {
      const f = b.fields ?? {}
      if ('summary' in f) i.summary = f.summary
      if ('description' in f) i.description = f.description
      if ('labels' in f) i.labels = f.labels
      if ('priority' in f) i.priority = f.priority?.name ?? null
      return void res.writeHead(204).end()
    }
    if (i && im![2] === '/transitions' && req.method === 'GET') return json(res, 200, { transitions: Object.keys(JIRA_STATUS).filter((s) => s !== i.status).map((s) => ({ id: `t${s}`, to: { id: s } })) })
    if (i && im![2] === '/transitions' && req.method === 'POST') {
      i.status = String(b.transition?.id ?? '').slice(1)
      return void res.writeHead(204).end()
    }
    if (i && im![2] === '/comment' && req.method === 'GET') return json(res, 200, { comments: [...i.comments].reverse().map((c) => ({ ...c, author: { accountId: 'acc-1', displayName: 'Robin Example' } })) })
    if (i && im![2] === '/comment' && req.method === 'POST') {
      const c = { id: String(i.comments.length + 1), body: b.body, created: new Date().toISOString() }
      i.comments.push(c)
      return json(res, 201, { ...c, author: { accountId: 'acc-1', displayName: 'Robin Example' } })
    }
    if (p === '/rest/api/3/myself') return json(res, 200, { accountId: 'acc-1', displayName: 'Robin Example', emailAddress: 'robin@example.com' })
    if (p === '/rest/agile/1.0/board')
      return json(res, 200, {
        isLast: true,
        values: [
          { id: 7, name: 'ORBIT board', type: 'scrum', location: { projectKey: 'ORBIT', projectName: 'Orbit' } },
          { id: 9, name: 'Helpdesk', type: 'kanban', location: { projectKey: 'DESK', projectName: 'Desk' } }
        ]
      })
    json(res, 404, { errorMessages: ['Not found'] })
  })
  await new Promise<void>((ok) => server.listen(o.port ?? 0, '127.0.0.1', () => ok()))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    writes,
    jql,
    close: () =>
      new Promise((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      })
  }
}
