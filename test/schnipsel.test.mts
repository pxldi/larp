// The schnipsel tracker: cards as issues, the event catch-up, the live socket and its reconnects, all against
// fakes (no server, no network).
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type * as S from '../src/main/schnipsel/api.mts'
import { catchUp, EventLog, LiveFeed, type SocketLike } from '../src/main/schnipsel/events.mts'
import { byOthers, columnsOf, markdown, toActivity, toAttachment, toComment, toIssue, type MapContext } from '../src/main/schnipsel/map.mts'
import { SchnipselTracker } from '../src/main/schnipsel/tracker.mts'
import { freeId, parseTrackersFile, withTracker } from '../shared/trackers-config.mts'

const person = (id: number, name: string): S.Person => ({ id, username: name.toLowerCase(), name, email: null, avatarUrl: null })
const ME = person(1, 'Alex')
const SAM = person(2, 'Sam')
const me: S.Me = { ...ME, via: 'wusel' }

const columns: S.Column[] = [
  { id: 12, boardId: 3, name: 'Done', category: 'done', position: 2 },
  { id: 10, boardId: 3, name: 'To do', category: 'todo', position: 0 },
  { id: 11, boardId: 3, name: 'Doing', category: 'doing', position: 1 }
]

const card = (n: number, extra: Partial<S.Card> = {}): S.Card => ({
  key: `SN-${n}`,
  number: n,
  projectKey: 'SN',
  boardId: 3,
  columnId: 10,
  category: 'todo',
  position: 0,
  title: `Card ${n}`,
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
  trashed: false,
  ...extra
})

let nextId = 100
const event = (payload: S.EventPayload, extra: Partial<S.EventMeta> = {}): S.SchnipselEvent =>
  ({
    id: nextId++,
    at: '2026-12-02T10:00:00.000Z',
    actor: SAM,
    via: null,
    projectKey: 'SN',
    boardId: 3,
    cardKey: 'SN-1',
    ...extra,
    ...payload
  }) as S.SchnipselEvent

const comment = (body: string, author = SAM, via: string | null = null): S.Comment => ({
  id: 7,
  cardKey: 'SN-1',
  body,
  author,
  via,
  createdAt: '2026-12-02T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z'
})

const ctx = (extra: Partial<MapContext> = {}): MapContext => ({
  me: ME.id,
  columns,
  titles: new Map([['SN-1', 'Card 1']]),
  touched: new Map(),
  ...extra
})

test('columns come in board order with their category', () => {
  assert.deepEqual(columnsOf(columns), [
    { name: 'To do', statusIds: ['10'], category: 'new' },
    { name: 'Doing', statusIds: ['11'], category: 'indeterminate' },
    { name: 'Done', statusIds: ['12'], category: 'done' }
  ])
})

test('a card becomes an issue with what only schnipsel has', () => {
  const i = toIssue(
    card(1, {
      columnId: 11,
      category: 'doing',
      priority: 'urgent',
      labels: ['ui'],
      assignee: ME,
      description: 'Hello **there**',
      cover: { attachmentId: 4, url: '/api/v1/attachments/4/content', width: 800, height: 400 },
      checklist: { total: 3, done: 1 }
    }),
    ctx()
  )
  assert.equal(i.statusId, '11')
  assert.equal(i.statusName, 'Doing')
  assert.equal(i.statusCategory, 'indeterminate')
  assert.equal(i.priority, 'Urgent')
  assert.equal(i.mine, true)
  assert.equal(i.assignee, 'Alex')
  assert.equal(i.inSprint, true)
  assert.equal(i.subtask, false)
  assert.equal(i.cover, '/api/v1/attachments/4/content')
  assert.deepEqual(i.checklist, { total: 3, done: 1 })
  assert.equal(i.descriptionHtml, '<p>Hello <strong>there</strong></p>')
})

test('a sub-task names its parent; a card with no checklist has none', () => {
  const i = toIssue(card(2, { parentKey: 'SN-1' }), ctx())
  assert.equal(i.subtask, true)
  assert.deepEqual(i.parent, { key: 'SN-1', summary: 'Card 1' })
  assert.equal(i.checklist, null)
  assert.equal(i.mine, false)
})

test('an event newer than updatedAt (a comment) moves the issue forward, an older one does not', () => {
  const touched = new Map([['SN-1', '2026-12-03T09:00:00.000Z'], ['SN-2', '2026-11-01T00:00:00.000Z']])
  assert.equal(toIssue(card(1), ctx({ touched })).updated, '2026-12-03T09:00:00.000Z')
  assert.equal(toIssue(card(2), ctx({ touched })).updated, '2026-12-01T10:00:00.000Z')
})

test('markdown keeps raw HTML escaped and images as images (the ticket view loads them)', () => {
  const html = markdown('<script>alert(1)</script>\n\n![shot](/api/v1/attachments/9/content)')
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes('<img src="/api/v1/attachments/9/content" alt="shot" />'))
})

test('attachments: the cover is marked, pictures and files apart', () => {
  const base = { cardKey: 'SN-1', createdBy: ME, via: null, createdAt: '2026-12-01T10:00:00.000Z' }
  const pic = { ...base, id: 14, name: 'image.png', contentType: 'image/png', size: 812, width: 16, height: 16, image: true, url: '/api/v1/attachments/14/content' }
  const pdf = { ...base, id: 16, name: 'notes.pdf', contentType: 'application/pdf', size: 9000, width: null, height: null, image: false, url: '/api/v1/attachments/16/content' }
  const cover = { attachmentId: 14, url: pic.url, width: 16, height: 16 }
  assert.deepEqual(toAttachment(pic, cover), { id: '14', name: 'image.png', size: 812, type: 'image/png', image: true, width: 16, height: 16, cover: true })
  assert.equal(toAttachment(pdf, cover).cover, false)
  assert.equal(toAttachment(pdf, null).image, false)
})

test('comments: mine through wusel or the browser, an agent of mine shows its token', () => {
  assert.equal(toComment(comment('hi', ME, null), me).mine, true)
  assert.equal(toComment(comment('hi', ME, 'wusel'), me).mine, true)
  const agent = toComment(comment('done', ME, 'claude'), me)
  assert.equal(agent.mine, false)
  assert.equal(agent.author, 'Alex · claude')
  assert.equal(toComment(comment('**yo**'), me).html, '<p><strong>yo</strong></p>')
})

test('only others are news: other people, and my own agents', () => {
  const c = { type: 'comment.created', comment: comment('x') } as const
  assert.equal(byOthers(event(c), me), true)
  assert.equal(byOthers(event(c, { actor: ME }), me), false)
  assert.equal(byOthers(event(c, { actor: ME, via: 'wusel' }), me), false)
  assert.equal(byOthers(event(c, { actor: ME, via: 'claude' }), me), true)
})

test('events become activity like Jira changes', () => {
  const ref = (id: number, name: string, category: S.Category): S.ColumnRef => ({ id, name, category })
  assert.deepEqual(
    toActivity(event({ type: 'card.moved', card: card(1), from: ref(10, 'To do', 'todo'), to: ref(11, 'Doing', 'doing') }), 'Card 1').map(
      (a) => [a.kind, a.text, a.who]
    ),
    [['status', 'To do → Doing', 'Sam']]
  )
  assert.deepEqual(
    toActivity(
      event({
        type: 'card.updated',
        card: card(1),
        changes: [
          { field: 'assignee', from: null, to: ME },
          { field: 'title', from: 'a', to: 'b' }
        ]
      }),
      'Card 1'
    ).map((a) => [a.kind, a.text]),
    [
      ['assigned', 'assigned to Alex'],
      ['change', 'Title changed']
    ]
  )
  const c = toActivity(event({ type: 'comment.created', comment: comment('Looks **good**') }, { via: 'claude' }), 'Card 1')[0]
  assert.equal(c.kind, 'comment')
  assert.equal(c.text, 'Looks good')
  assert.equal(c.who, 'Sam · claude')
  assert.deepEqual(toActivity(event({ type: 'board.updated', board: { id: 3, projectKey: 'SN', name: 'B', position: 0 } }, { cardKey: null }), ''), [])
})

const page = (events: S.SchnipselEvent[], lastEventId: number, more: boolean): S.EventsPage => ({ events, lastEventId, more })

test('catch-up follows `more` until the end and never moves the cursor back', async () => {
  const asked: number[] = []
  const a = event({ type: 'comment.created', comment: comment('a') }, { id: 11 })
  const b = event({ type: 'comment.created', comment: comment('b') }, { id: 15 })
  const r = await catchUp(async (since) => {
    asked.push(since)
    return since === 10 ? page([a], 11, true) : since === 11 ? page([b], 15, true) : page([], since, false)
  }, 10)
  assert.deepEqual(asked, [10, 11, 15])
  assert.deepEqual(
    r.events.map((e) => e.id),
    [11, 15]
  )
  assert.equal(r.cursor, 15)
  assert.equal(r.complete, true)
})

test('catch-up gives up after maxPages and says so', async () => {
  let n = 0
  const r = await catchUp(async (since) => page([], since + 1000, (n++, true)), 0, 3)
  assert.equal(n, 3)
  assert.equal(r.cursor, 3000)
  assert.equal(r.complete, false)
})

test('the event log keeps each event once and the largest id as cursor', () => {
  const log = new EventLog(5)
  const e1 = event({ type: 'comment.created', comment: comment('a') }, { id: 20, cardKey: 'SN-1', at: '2026-12-02T10:00:00.000Z' })
  const e2 = event({ type: 'comment.created', comment: comment('b') }, { id: 21, cardKey: 'SN-1', at: '2026-12-02T11:00:00.000Z' })
  assert.equal(log.add([e2, e1]).length, 2)
  assert.equal(log.add([e1]).length, 0)
  assert.equal(log.cursor, 21)
  log.advance(19)
  assert.equal(log.cursor, 21)
  assert.equal(log.touched().get('SN-1'), '2026-12-02T11:00:00.000Z')
  assert.deepEqual(
    log.forCard('SN-1').map((e) => e.id),
    [20, 21]
  )
})

/** A socket that does what the test tells it to. */
class FakeSocket extends EventEmitter implements SocketLike {
  closed = false
  since: number | null
  constructor(since: number | null) {
    super()
    this.since = since
  }
  send(): void {}
  close(): void {
    this.drop()
  }
  terminate(): void {
    this.drop()
  }
  drop(): void {
    if (this.closed) return
    this.closed = true
    this.emit('close', 1006)
  }
  say(m: S.LiveMessage): void {
    this.emit('message', Buffer.from(JSON.stringify(m)))
  }
}

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))

test('the live feed reconnects after a drop and asks for what it missed', async () => {
  const sockets: FakeSocket[] = []
  const got: number[] = []
  const log = new EventLog(40)
  const feed = new LiveFeed({
    connect: (since) => {
      const s = new FakeSocket(since)
      sockets.push(s)
      return s
    },
    cursor: () => log.cursor,
    onHello: () => {},
    onEvent: (e) => {
      log.add([e])
      got.push(e.id)
    },
    backoff: [1, 1]
  })
  feed.start()
  assert.equal(sockets.length, 1)
  assert.equal(sockets[0].since, 40)
  sockets[0].say({ t: 'hello', me, lastEventId: 41 })
  sockets[0].say({ t: 'event', event: event({ type: 'comment.created', comment: comment('a') }, { id: 41 }) })
  sockets[0].drop()
  await tick()
  assert.equal(sockets.length, 2)
  assert.equal(sockets[1].since, 41, 'reconnects from the last event seen')
  sockets[1].say({ t: 'event', event: event({ type: 'comment.created', comment: comment('b') }, { id: 42 }) })
  sockets[1].emit('message', 'not json')
  feed.stop()
  assert.equal(sockets[1].closed, true)
  await tick()
  assert.equal(sockets.length, 2, 'no reconnect after stop')
  assert.deepEqual(got, [41, 42])
})

test('a silent socket counts as dead and is replaced', async () => {
  const sockets: FakeSocket[] = []
  const feed = new LiveFeed({
    connect: (since) => {
      const s = new FakeSocket(since)
      sockets.push(s)
      return s
    },
    cursor: () => null,
    onHello: () => {},
    onEvent: () => {},
    backoff: [1],
    heartbeatMs: 10
  })
  feed.start()
  sockets[0].emit('open')
  await tick(40)
  feed.stop()
  assert.ok(sockets.length >= 2)
  assert.equal(sockets[0].closed, true)
})

/** A schnipsel server in memory: just the routes the tracker calls. */
function fakeServer(state: { board: S.BoardSnapshot; events: S.SchnipselEvent[]; calls: string[]; bodies: unknown[] }): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input))
    const path = u.pathname.replace('/api/v1', '')
    const method = init?.method ?? 'GET'
    state.calls.push(`${method} ${path}${u.search}`)
    if (init?.body) state.bodies.push(JSON.parse(String(init.body)))
    const json = (body: unknown, status = 200): Response =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (path === '/me') return json(me)
    if (path === '/boards/3') return json(state.board)
    if (path === '/events') {
      const since = Number(u.searchParams.get('since'))
      const events = state.events.filter((e) => e.id > since)
      return json(page(events, events.at(-1)?.id ?? since, false))
    }
    if (path === '/cards/SN-1/links' && method === 'POST') return json({}, 201)
    return json({ error: { code: 'not_found', message: `No route ${path}` } }, 404)
  }) as typeof fetch
}

const boardSnap = (lastEventId: number, cards: S.Card[]): S.BoardSnapshot => ({
  project: { id: 1, key: 'SN', name: 'Side', description: '', createdAt: '2026-11-01T00:00:00.000Z' },
  board: { id: 3, projectKey: 'SN', name: 'Main', position: 0 },
  columns,
  cards,
  subtasks: [],
  members: [ME, SAM],
  labels: [],
  lastEventId,
  fetchedAt: '2026-12-02T12:00:00.000Z'
})

test('after a restart the tracker catches up from its saved cursor and reports what others did', async () => {
  const state = {
    board: boardSnap(60, [card(1), card(2)]),
    events: [
      event({ type: 'comment.created', comment: comment('While you were away') }, { id: 51, at: '2026-12-02T11:00:00.000Z' }),
      event({ type: 'comment.created', comment: comment('Mine, from the browser', ME) }, { id: 52, actor: ME, at: '2026-12-02T11:05:00.000Z' }),
      event({ type: 'comment.created', comment: comment('Elsewhere') }, { id: 53, boardId: 9, cardKey: 'SN-77' }),
      event({ type: 'link.added', link: { id: 1, cardKey: 'SN-1', kind: 'pr', ref: '12', url: null, title: 'PR 12', createdBy: ME, via: 'claude', createdAt: '' } }, { id: 54, actor: ME, via: 'claude', at: '2026-12-02T11:10:00.000Z' })
    ],
    calls: [] as string[],
    bodies: [] as unknown[]
  }
  let saved: number | null = null
  const t = new SchnipselTracker({
    id: 'sn',
    name: 'schnipsel',
    url: 'https://kanban.example/',
    board: 3,
    prefixes: [],
    token: 't0k',
    fetch: fakeServer(state),
    cursor: { load: async () => 50, save: async (id) => void (saved = id) }
  })
  const b = await t.snapshot()
  assert.ok(state.calls.includes('GET /events?since=50&project=SN&limit=1000'))
  assert.equal(saved, 60)
  assert.equal(b.boardName, 'Side · Main')
  assert.deepEqual(t.prefixes, ['SN'])
  assert.equal(t.issueUrl, 'https://kanban.example/{key}')
  // The comment moved SN-1 forward although its updatedAt did not change.
  assert.equal(b.issues.find((i) => i.key === 'SN-1')!.updated, '2026-12-02T11:10:00.000Z')
  const act = await t.activity('SN-1', 'Card 1', '2026-12-01T10:00:00.000Z')
  assert.deepEqual(
    act.map((a) => [a.kind, a.who, a.text]),
    [
      ['comment', 'Sam', 'While you were away'],
      ['change', 'Alex · claude', 'Linked pr PR 12']
    ]
  )
  assert.deepEqual(await t.activity('SN-77', 'x', '2026-01-01T00:00:00.000Z'), [], 'other boards are not kept')
})

test('a first start begins at the board cursor without old news', async () => {
  const state = { board: boardSnap(60, [card(1)]), events: [], calls: [] as string[], bodies: [] as unknown[] }
  const t = new SchnipselTracker({ id: 'sn', name: 'schnipsel', url: 'https://kanban.example', board: 3, prefixes: ['SN'], token: 't', fetch: fakeServer(state) })
  await t.snapshot()
  assert.ok(!state.calls.some((c) => c.startsWith('GET /events')))
  assert.equal(t.log.cursor, 60)
})

test('a session started from a card links itself and its branch', async () => {
  const state = { board: boardSnap(1, []), events: [], calls: [] as string[], bodies: [] as unknown[] }
  const t = new SchnipselTracker({ id: 'sn', name: 'schnipsel', url: 'https://kanban.example', board: 3, prefixes: ['SN'], token: 't', fetch: fakeServer(state) })
  await t.linkSession('SN-1', { id: 's-123', name: 'SN-1 tidy up', branch: 'feat/sn-1-tidy-up' })
  assert.deepEqual(state.calls, ['POST /cards/SN-1/links', 'POST /cards/SN-1/links'])
  assert.deepEqual(state.bodies, [
    { kind: 'session', ref: 's-123', title: 'SN-1 tidy up' },
    { kind: 'branch', ref: 'feat/sn-1-tidy-up' }
  ])
})

test('trackers.json takes a schnipsel board and keeps everything else', () => {
  const raw = {
    trackers: [{ id: 'jira', kind: 'jira', site: 'https://x.example', email: 'a@x.example', board: 1, jql: 'project = PROJ' }],
    projectsDir: '~/code',
    extensions: { chat: { agent: 'me' } },
    note: 'kept'
  }
  const id = freeId(raw, 'schnipsel')
  assert.equal(id, 'schnipsel')
  const next = withTracker(raw, { id, kind: 'schnipsel', name: 'Side', url: 'https://kanban.example/', board: 3, prefixes: ['SN'] })
  assert.equal(next.note, 'kept')
  assert.deepEqual(next.extensions, raw.extensions)
  const parsed = parseTrackersFile(next)
  assert.deepEqual(parsed.trackers[1], { id: 'schnipsel', kind: 'schnipsel', name: 'Side', url: 'https://kanban.example', board: 3, prefixes: ['SN'] })
  assert.equal(freeId(next, 'schnipsel'), 'schnipsel-2')
  assert.throws(() => withTracker(next, { id: 'schnipsel-2', kind: 'schnipsel', url: 'https://k.example', prefixes: ['SN'] }), /SN belongs to both/)
  assert.throws(() => parseTrackersFile({ trackers: [{ id: 's', kind: 'schnipsel', url: 'kanban.example' }] }), /http/)
  assert.equal((parseTrackersFile({ trackers: [{ id: 's', kind: 'schnipsel', url: 'http://localhost:3000' }] }).trackers[0] as { board: unknown }).board, null)
})

test('attachment bytes come from the file route with the token; anything but an id is refused', async () => {
  const seen: { url: string; auth: string | null }[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(input), auth: new Headers(init?.headers).get('authorization') })
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
  }) as typeof fetch
  const t = new SchnipselTracker({ id: 'sn', name: 'schnipsel', url: 'https://kanban.example', board: 3, prefixes: ['SN'], token: 't0k', fetch: f })
  const got = await t.attachment('SN-1', '14')
  assert.deepEqual([...got!.data], [1, 2, 3])
  assert.equal(got!.type, 'image/png')
  assert.deepEqual(seen, [{ url: 'https://kanban.example/api/v1/attachments/14/content', auth: 'Bearer t0k' }])
  await assert.rejects(t.attachment('SN-1', '../me'), /Not an attachment id/)
  await assert.rejects(t.attachment('SN-1', 'https://evil.example/x'), /Not an attachment id/)
})
