// A pretend schnipsel (OAuth, API v1, MCP) and a pretend Jira Cloud on localhost, for the tests and for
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

export interface FakeSchnipsel {
  url: string
  server: Server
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

function snapshot(boardId: number): unknown {
  const p = PROJECTS.find((x) => x.boards.some((b) => b.id === boardId)) ?? PROJECTS[0]
  const board = p.boards[0]
  const columns = [
    { id: 10, boardId, name: 'To do', category: 'todo', position: 0 },
    { id: 11, boardId, name: 'Doing', category: 'doing', position: 1 },
    { id: 12, boardId, name: 'Done', category: 'done', position: 2 }
  ]
  const titles = ['Oil the hinges', 'Sort the seed tins', 'Fix the rain gauge', 'Paint the door', 'Label the shelves']
  const cards = titles.map((title, i) => ({
    key: `${p.key}-${i + 1}`,
    number: i + 1,
    projectKey: p.key,
    boardId,
    columnId: 10 + (i % 3),
    category: ['todo', 'doing', 'done'][i % 3],
    position: i,
    title,
    description: '',
    priority: i === 0 ? 'high' : null,
    labels: [],
    assignee: i % 2 ? ME : null,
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
  }))
  const { boards: _b, ...project } = p
  return { project, board, columns, cards, subtasks: [], members: [ME], labels: [], lastEventId: 1, fetchedAt: new Date().toISOString() }
}

export async function fakeSchnipsel(o: { accessSeconds?: number; port?: number } = {}): Promise<FakeSchnipsel> {
  const clients = new Set<string>()
  const codes = new Map<string, { client: string; redirect: string; challenge: string }>()
  const access = new Map<string, number>()
  /** refresh token -> client; replaced ones are remembered to catch reuse. */
  const refresh = new Map<string, string>()
  const replaced = new Set<string>()
  const stats = { refreshes: 0, reused: 0, registered: 0 }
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
      if (p === '/api/v1/me') return json(res, 200, { ...ME, via: 'wusel' })
      if (p === '/api/v1/projects') return json(res, 200, PROJECTS)
      const m = p.match(/^\/api\/v1\/boards\/(\d+)$/)
      if (m) return json(res, 200, snapshot(Number(m[1])))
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

/** Jira Cloud's few endpoints the setup needs: who am I, and the boards. Token `jira-example-token`. */
export async function fakeJira(o: { port?: number } = {}): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const want = `Basic ${Buffer.from('robin@example.com:jira-example-token').toString('base64')}`
    if (req.headers.authorization !== want) return json(res, 401, { errorMessages: ['Client must be authenticated to access this resource.'] })
    const p = new URL(req.url ?? '/', 'http://x').pathname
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
    close: () =>
      new Promise((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      })
  }
}
