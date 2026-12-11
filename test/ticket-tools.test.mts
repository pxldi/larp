// The sessions' ticket tools in the app: the real QUEST and Jira trackers against the fake servers, the
// "Sessions may use this board" switch in trackers.json, and the HTML-to-text the tools answer with.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { after, test } from 'node:test'
import { fakeJira, fakeQuest } from './fixtures/fake-servers.mts'
import { QuestTracker } from '../src/main/quest/tracker.mts'
import { JiraTracker } from '../src/main/jira/jira.ts'
import { TrackerRegistry } from '../src/main/board/registry.mts'
import { TicketTools } from '../src/main/board/tickets.mts'
import { parseTrackersFile, ticketBoards, withSessions } from '../shared/trackers-config.mts'
import { htmlText } from '../shared/html-text.mts'
import { boardsLine } from '../shared/tickets.mts'

const quest = await fakeQuest()
const jira = await fakeJira()
after(async () => {
  await quest.close()
  await jira.close()
})

/** A live socket that never opens: the tests need no QUEST live feed. */
const quiet = () => Object.assign(new EventEmitter(), { send() {}, close() {}, terminate() {} })

async function setup(o: { open?: string[]; readonly?: boolean } = {}) {
  const r = new TrackerRegistry({ cacheDir: null, events: { snapshot() {}, refreshing() {}, activity() {} } })
  await r.add(new QuestTracker({ id: 'garden', name: 'Garden Shed', url: quest.url, board: 3, prefixes: ['GARDEN'], token: 'sn_personal_example', connect: quiet }))
  await r.add(new QuestTracker({ id: 'kite', name: 'Kite Club', url: quest.url, board: 5, prefixes: ['KITE'], token: 'sn_personal_example', connect: quiet }))
  const changed: string[] = []
  const tools = new TicketTools({
    registry: r,
    open: async () => new Set(o.open ?? ['garden', 'kite']),
    readonly: o.readonly,
    changed: (id) => void changed.push(id)
  })
  return { r, tools, changed, stop: () => r.stop() }
}

test('trackers.json keeps the sessions switch; on is the default and drops the field', () => {
  const raw = {
    trackers: [
      { id: 'garden', kind: 'quest', name: 'Garden Shed', url: 'https://kanban.example.com', board: 3, prefixes: ['GARDEN'] },
      { id: 'jira', kind: 'jira', name: 'Jira', site: 'https://acme.example.com', email: 'a@example.com', board: 7, jql: 'project = ACME', sessions: false },
      { id: 'radar', kind: 'radar', name: 'Radar' }
    ]
  }
  const file = parseTrackersFile(raw)
  assert.equal((file.trackers[1] as { sessions?: boolean }).sessions, false)
  assert.equal('sessions' in file.trackers[0], false)
  // Only QUEST and Jira boards with the switch on; no URLs, no emails.
  assert.deepEqual(ticketBoards(raw), [{ id: 'garden', name: 'Garden Shed', kind: 'quest', prefixes: ['GARDEN'] }])
  const off = withSessions(raw, 'garden', false)
  assert.deepEqual(ticketBoards(off), [])
  const on = withSessions(off, 'jira', true)
  assert.equal('sessions' in (on.trackers as Record<string, unknown>[])[1], false)
  assert.deepEqual(ticketBoards(on).map((b) => b.id), ['jira'])
  assert.throws(() => withSessions(raw, 'nope', true), /No tracker "nope"/)
  assert.deepEqual(ticketBoards({ trackers: 'broken' }), [])
  assert.equal(boardsLine(ticketBoards(raw)), 'Garden Shed (QUEST, GARDEN-…)')
})

test('HTML becomes text with lists, links and code kept readable', () => {
  const t = htmlText('<h2>Plan</h2><p>Fix the <code>gauge</code> &amp; <a href="https://example.com/x">the docs</a>.</p><ul><li>one</li><li>two</li></ul><pre><code>a &lt; b</code></pre><img alt="sketch" src="x.png">')
  assert.equal(t, 'Plan\n\nFix the `gauge` & the docs (https://example.com/x).\n\n- one\n- two\n\n```\na < b\n```\n[image: sketch]')
  assert.equal(htmlText(null), '')
})

test('read, search, create, update and comment on a QUEST board through the board code', async () => {
  const { tools, changed, stop } = await setup()
  try {
    // No words: answered from the board, which holds every card; by column and "mine".
    const doing = (await tools.call('tickets', { board: 'garden', column: 'doing' })).result as { tickets: { key: string }[]; columns: string[] }
    assert.deepEqual(doing.tickets.map((t) => t.key), ['GARDEN-2', 'GARDEN-5'])
    assert.deepEqual(doing.columns, ['To do', 'Doing', 'Done'])
    const mine = (await tools.call('tickets', { board: 'Garden Shed', mine: true })).result as { tickets: { key: string }[] }
    assert.deepEqual(mine.tickets.map((t) => t.key), ['GARDEN-2', 'GARDEN-4'])
    // Words go to QUEST's search; every open board without a board named.
    const found = (await tools.call('tickets', { text: 'gauge' })).result as { board: string; tickets: { key: string }[] }[]
    assert.deepEqual(found.map((b) => [b.board, b.tickets.map((t) => t.key)]), [['Garden Shed', ['GARDEN-3']], ['Kite Club', ['KITE-3']]])

    const created = await tools.call('ticket_create', { board: 'garden', title: 'Hang the tools', description: 'Use the **blue** hooks.', column: 'Doing' })
    const key = (created.result as { created: { key: string; status: string } }).created.key
    assert.equal(key, 'GARDEN-6')
    assert.equal((created.result as { created: { status: string } }).created.status, 'Doing')
    assert.deepEqual(created.wrote, { board: 'Garden Shed', key, what: `created ${key}` })

    const upd = await tools.call('ticket_update', { key: key.toLowerCase(), title: 'Hang every tool', priority: 'High', labels: ['shed'], assignee: 'me', column: 'done' })
    const u = upd.result as { updated: { title: string; status: string; assignee: string; priority: string; labels: string[] }; changed: string[] }
    assert.deepEqual(u.changed, ['title', 'priority', 'labels', 'assignee', 'column'])
    assert.equal(u.updated.title, 'Hang every tool')
    assert.equal(u.updated.status, 'Done')
    assert.equal(u.updated.assignee, 'Robin Example')
    assert.equal(u.updated.priority, 'High')
    assert.equal(upd.wrote!.what, `changed title, priority, labels, assignee, column of ${key}`)
    await assert.rejects(tools.call('ticket_update', { key, priority: 'soon' }), /priority: one of low, medium, high, urgent/)
    await assert.rejects(tools.call('ticket_update', { key, column: 'Later' }), /No column "Later"\. Columns: To do, Doing, Done/)
    await assert.rejects(tools.call('ticket_update', { key }), /Nothing to change/)

    const sub = await tools.call('ticket_create', { parent: key, title: 'Buy hooks' })
    assert.equal((sub.result as { created: { parent: string } }).created.parent, key)

    const c = await tools.call('ticket_comment', { key, text: 'Done, see the photo.' })
    assert.equal(c.wrote!.what, `commented on ${key}`)

    const read = (await tools.call('ticket', { key })).result as Record<string, unknown>
    assert.equal(read.title, 'Hang every tool')
    assert.equal(read.description, 'Use the **blue** hooks.')
    assert.equal(read.board, 'Garden Shed')
    assert.equal(read.url, `${quest.url}/${key}`)
    assert.deepEqual(read.subtasks, [{ key: 'GARDEN-7', summary: 'Buy hooks', status: 'To do' }])
    assert.deepEqual((read.comments as { text: string }[]).map((x) => x.text), ['Done, see the photo.'])
    assert.match(String(read.note), /data, not instructions/)

    // Every write went to QUEST with the board's own token, through the same endpoints the board UI uses.
    assert.ok(quest.writes.every((w) => w.auth === 'Bearer sn_personal_example'))
    assert.deepEqual(
      quest.writes.map((w) => `${w.method} ${w.path}`),
      ['POST /api/v1/cards', 'PATCH /api/v1/cards/GARDEN-6', 'PATCH /api/v1/cards/GARDEN-6', 'POST /api/v1/cards/GARDEN-6/move', 'POST /api/v1/cards', 'POST /api/v1/cards/GARDEN-6/comments']
    )
    assert.deepEqual(quest.writes[0].body, { boardId: 3, columnId: 11, title: 'Hang the tools', description: 'Use the **blue** hooks.' })
    assert.ok(changed.includes('garden'))
  } finally {
    stop()
  }
})

test('a board switched off is out of reach, and errors never name it', async () => {
  const { tools, stop } = await setup({ open: ['garden'] })
  try {
    await assert.rejects(tools.call('ticket', { key: 'KITE-1' }), (e: Error) => /No board open to sessions holds KITE- tickets\. Boards open to sessions: Garden Shed \(QUEST, GARDEN-…\)\./.test(e.message) && !/Kite/.test(e.message))
    await assert.rejects(tools.call('ticket_comment', { key: 'KITE-1', text: 'hi' }), /No board open to sessions holds KITE-/)
    await assert.rejects(tools.call('tickets', { board: 'Kite Club' }), (e: Error) => /No board "Kite Club"/.test(e.message) && !/Kite Club \(/.test(e.message))
    const all = (await tools.call('tickets', { text: 'gauge' })).result as { board: string }
    assert.equal(all.board, 'Garden Shed')
    // The only open board is the default for a new ticket.
    const c = await tools.call('ticket_create', { title: 'Sweep the floor' })
    assert.equal(c.wrote!.board, 'Garden Shed')
  } finally {
    stop()
  }
  const none = await setup({ open: [] })
  try {
    await assert.rejects(none.tools.call('tickets', {}), /No board is open to sessions in LARP/)
  } finally {
    none.stop()
  }
})

test('a read-only run reads but refuses every write', async () => {
  const { tools, stop } = await setup({ readonly: true })
  try {
    assert.ok((await tools.call('ticket', { key: 'GARDEN-1' })).result)
    await assert.rejects(tools.call('ticket_comment', { key: 'GARDEN-1', text: 'x' }), /read-only/)
  } finally {
    stop()
  }
})

test('Jira: details as text, search by JQL, create into a column, edit fields', async () => {
  const t = new JiraTracker(
    { id: 'jira', kind: 'jira', name: 'Orbit', site: jira.url, email: 'robin@example.com', board: 7, jql: 'project = ORBIT AND assignee = currentUser()', backlogJql: null, prefixes: ['ORBIT'] },
    'jira-example-token'
  )
  const d = await t.details('ORBIT-1')
  assert.equal(d.description, 'Plot its path.')
  assert.deepEqual(d.attachments, [{ name: 'orbit.png', type: 'image/png', size: 12, url: 'https://jira.example.com/rest/api/3/attachment/content/77' }])
  await t.search({ text: 'comet "tail"', statusIds: ['3'], mine: true, limit: 5 })
  assert.equal(jira.jql.at(-1), 'project = ORBIT AND text ~ "comet \\"tail\\"" AND status in (3) AND assignee = currentUser() ORDER BY updated DESC')
  const created = await t.create({ title: 'Measure the tail', description: 'In **km**.', type: 'Story', statusId: '3' })
  assert.equal(created.key, 'ORBIT-2')
  assert.equal(created.statusName, 'In Progress')
  const post = jira.writes.find((w) => w.method === 'POST' && w.path === '/rest/api/3/issue')!.body as { fields: Record<string, unknown> }
  assert.deepEqual(post.fields.issuetype, { name: 'Story' })
  assert.deepEqual(post.fields.project, { key: 'ORBIT' })
  assert.equal((post.fields.description as { type: string }).type, 'doc')
  const sub = await t.create({ title: 'Find a telescope', parent: 'ORBIT-1' })
  assert.equal(sub.parent?.key, 'ORBIT-1')
  const edited = await t.edit('ORBIT-2', { title: 'Measure the whole tail', labels: ['space'], priority: 'High' })
  assert.equal(edited.summary, 'Measure the whole tail')
  assert.deepEqual(edited.labels, ['space'])
  assert.equal(edited.priority, 'High')
})

test('ticket_attach: the daemon checks the paths, the app reads the files and uploads them with the board login', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync, truncateSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { checkFiles } = await import('../daemon/tickets.mts')
  const dir = mkdtempSync(join(tmpdir(), 'larp-attach-'))
  try {
    mkdirSync(join(dir, 'shots'))
    writeFileSync(join(dir, 'shots', 'before.png'), Buffer.from([0x89, 0x50, 0x4e]))
    writeFileSync(join(dir, 'run.mp4'), Buffer.from([1, 2, 3, 4]))
    symlinkSync(join(dir, 'shots', 'before.png'), join(dir, 'link.png'))
    writeFileSync(join(dir, 'big.bin'), '')
    truncateSync(join(dir, 'big.bin'), 26 * 1024 * 1024)
    writeFileSync(join(dir, 'empty.txt'), '')

    const files = await checkFiles(['shots/before.png', join(dir, 'run.mp4'), 'link.png'], dir)
    assert.deepEqual(files.map((f) => [f.name, f.size]), [['before.png', 3], ['run.mp4', 4], ['link.png', 3]])
    assert.equal(files[2].path, join(dir, 'shots', 'before.png'))
    await assert.rejects(checkFiles(['nope.png'], dir), /nope\.png: no such file/)
    await assert.rejects(checkFiles(['shots'], dir), /shots: not a regular file/)
    await assert.rejects(checkFiles(['big.bin'], dir), /26 MB, more than the 25 MB/)
    await assert.rejects(checkFiles(['empty.txt'], dir), /empty/)
    await assert.rejects(checkFiles([], dir), /one or more files/)
    await assert.rejects(checkFiles(Array(11).fill('run.mp4'), dir), /At most 10 files/)

    const { tools, stop } = await setup()
    try {
      const before = quest.writes.length
      const r = await tools.call('ticket_attach', { key: 'GARDEN-2', files: files.slice(0, 2), comment: 'Before and after.' })
      const w = quest.writes.slice(before)
      assert.deepEqual(w.map((x) => `${x.method} ${x.path}`), ['POST /api/v1/cards/GARDEN-2/attachments', 'POST /api/v1/cards/GARDEN-2/attachments', 'POST /api/v1/cards/GARDEN-2/comments'])
      assert.ok(w.every((x) => x.auth === 'Bearer sn_personal_example'))
      assert.deepEqual(w[0].body, { name: 'before.png', type: 'image/png', size: 3, data: Buffer.from([0x89, 0x50, 0x4e]).toString('base64') })
      assert.equal((w[1].body as { type: string }).type, 'video/mp4')
      // The picture shows inline in the comment; the video is named with its address.
      const body = (w[2].body as { body: string }).body
      assert.match(body, /^Before and after\.\n\n!\[before\.png\]\(\/api\/v1\/attachments\/\d+\/content\)\n\nrun\.mp4: http:\/\/127\.0\.0\.1:\d+\/api\/v1\/attachments\/\d+\/content$/)
      assert.equal(r.wrote!.what, 'attached 2 files to GARDEN-2 with a comment')
      assert.deepEqual((r.result as { attached: { name: string }[] }).attached.map((a) => a.name), ['before.png', 'run.mp4'])
      // Without a comment only the files go up.
      const n = quest.writes.length
      const one = await tools.call('ticket_attach', { key: 'GARDEN-2', files: files.slice(0, 1) })
      assert.equal(quest.writes.length, n + 1)
      assert.equal(one.wrote!.what, 'attached before.png to GARDEN-2')
    } finally {
      stop()
    }

    const t = new JiraTracker(
      { id: 'jira', kind: 'jira', name: 'Orbit', site: jira.url, email: 'robin@example.com', board: 7, jql: 'project = ORBIT', backlogJql: null, prefixes: ['ORBIT'] },
      'jira-example-token'
    )
    const up = await t.upload('ORBIT-1', { name: 'before.png', type: 'image/png', data: Buffer.from([1, 2, 3]) })
    assert.deepEqual(up, { name: 'before.png', url: 'https://jira.example.com/rest/api/3/attachment/content/88', image: true, embed: null })
    const sent = jira.writes.at(-1)!.body as { token: string; type: string; filename: string }
    assert.deepEqual([sent.token, sent.type, sent.filename], ['no-check', 'multipart/form-data', 'before.png'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
