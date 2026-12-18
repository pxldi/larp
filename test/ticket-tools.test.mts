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

    // A session that may be sandboxed names only files in its own folder, links followed.
    const outside = mkdtempSync(join(tmpdir(), 'larp-attach-outside-'))
    try {
      writeFileSync(join(outside, 'key.txt'), 'secret')
      symlinkSync(join(outside, 'key.txt'), join(dir, 'shots', 'innocent.png'))
      assert.deepEqual((await checkFiles(['shots/before.png', 'link.png'], dir, dir)).map((f) => f.name), ['before.png', 'link.png'])
      await assert.rejects(checkFiles([join(outside, 'key.txt')], dir, dir), /outside this session's folder/)
      await assert.rejects(checkFiles(['shots/innocent.png'], dir, dir), /outside this session's folder/)
      await assert.rejects(checkFiles(['../' + outside.split('/').pop() + '/key.txt'], dir, dir), /outside this session's folder/)
      assert.equal((await checkFiles(['shots/innocent.png'], dir)).length, 1)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }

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

type View = { done: number; total: number; lists: { id: string; name: string; done: number; total: number; items: { id: string; text: string; done: boolean; position: number }[] }[] }
const texts = (v: View, list = 0) => v.lists[list].items.map((i) => `${i.done ? 'x' : ' '} ${i.text}`)

test('ticket reads the checklists with item ids, positions and done/total', async () => {
  const { tools, stop } = await setup()
  try {
    const read = (await tools.call('ticket', { key: 'GARDEN-2' })).result as { checklists: View }
    assert.equal(read.checklists.done, 2)
    assert.equal(read.checklists.total, 7)
    assert.deepEqual(read.checklists.lists.map((l) => [l.id, l.name, l.done, l.total]), [['1', 'Steps', 2, 5], ['2', 'Checks', 0, 2]])
    assert.deepEqual(read.checklists.lists[0].items[2], { id: '103', text: 'Sort by sowing month', done: false, position: 2 })
    // A card without a checklist has no field for it.
    assert.equal('checklists' in ((await tools.call('ticket', { key: 'GARDEN-1' })).result as object), false)
  } finally {
    stop()
  }
})

test('ticket_checklist: many ticks in one call, one toast, items already so are skipped', async () => {
  const { r: reg, tools, changed, stop } = await setup()
  try {
    await reg.refresh('garden')
    const before = quest.writes.length
    const r = await tools.call('ticket_checklist', { key: 'garden-2', tick: ['sowing month', 104, '105', 'Empty the tins', 'no damp'], untick: ['Wipe the shelf'] })
    const w = quest.writes.slice(before)
    // "Empty the tins" was done already: four ticks and one untick reach QUEST.
    assert.deepEqual(w.map((x) => `${x.method} ${x.path} ${JSON.stringify(x.body)}`), [
      'PATCH /api/v1/checklist-items/103 {"done":true}',
      'PATCH /api/v1/checklist-items/104 {"done":true}',
      'PATCH /api/v1/checklist-items/105 {"done":true}',
      'PATCH /api/v1/checklist-items/106 {"done":true}',
      'PATCH /api/v1/checklist-items/102 {"done":false}'
    ])
    assert.ok(w.every((x) => x.auth === 'Bearer sn_personal_example'))
    assert.deepEqual(r.wrote, { board: 'Garden Shed', key: 'GARDEN-2', what: 'changed the checklist of GARDEN-2: ticked 4, unticked 1' })
    const v = (r.result as { checklists: View; changed: string[] }).checklists
    assert.deepEqual([v.done, v.total], [5, 7])
    assert.deepEqual(texts(v), ['x Empty the tins', '  Wipe the shelf', 'x Sort by sowing month', 'x Write new labels', 'x Put the tins back'])
    assert.ok(changed.includes('garden'))
    // The board's card shows the new count at once.
    assert.deepEqual(reg.last('garden')!.issues.find((i) => i.key === 'GARDEN-2')!.checklist, { done: 5, total: 7 })

    // Nothing left to do: no write, no toast.
    const n = quest.writes.length
    const again = await tools.call('ticket_checklist', { key: 'GARDEN-2', tick: ['Write new labels'] })
    assert.equal(quest.writes.length, n)
    assert.equal(again.wrote, undefined)
    assert.match(String((again.result as { note: string }).note), /already so/)
  } finally {
    stop()
  }
})

test('ticket_checklist: add several, rename, move and remove; make, rename and remove a checklist', async () => {
  const { tools, stop } = await setup()
  try {
    const r = await tools.call('ticket_checklist', {
      key: 'GARDEN-3',
      add: ['Read the gauge', 'Clean the funnel', 'Note the rain'],
      checklist: 'Weekly'
    })
    assert.equal(r.wrote!.what, 'changed the checklist of GARDEN-3: made the list "Weekly", added 3')
    let v = (r.result as { checklists: View }).checklists
    assert.deepEqual(texts(v), ['  Read the gauge', '  Clean the funnel', '  Note the rain'])
    const [read, clean] = v.lists[0].items

    const r2 = await tools.call('ticket_checklist', {
      key: 'GARDEN-3',
      add: ['Fetch a cloth'],
      add_at: 0,
      rename: [{ item: clean.id, text: 'Clean the funnel and the tube' }],
      move: [{ item: 'Note the rain', position: 1 }],
      remove: [read.id]
    })
    v = (r2.result as { checklists: View }).checklists
    assert.deepEqual(texts(v), ['  Fetch a cloth', '  Note the rain', '  Clean the funnel and the tube'])
    assert.deepEqual(v.lists[0].items.map((i) => i.position), [0, 1, 2])
    assert.equal(r2.wrote!.what, 'changed the checklist of GARDEN-3: added 1, renamed 1, moved 1, removed 1')

    const listId = v.lists[0].id
    const r3 = await tools.call('ticket_checklist', { key: 'GARDEN-3', checklist: 'weekly', rename_checklist: 'Every week' })
    assert.equal((r3.result as { checklists: View }).checklists.lists[0].name, 'Every week')
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-3', remove_checklist: true }), /remove_checklist needs checklist/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-3', checklist: listId, remove_checklist: true, tick: ['cloth'] }), /goes alone/)
    const r4 = await tools.call('ticket_checklist', { key: 'GARDEN-3', checklist: listId, remove_checklist: true })
    assert.equal(r4.wrote!.what, 'removed the checklist "Every week" from GARDEN-3')
    assert.deepEqual((r4.result as { checklists: View }).checklists.lists, [])
  } finally {
    stop()
  }
})

test('ticket_checklist checks every reference on the ticket itself before it writes', async () => {
  const { tools, stop } = await setup()
  try {
    const before = quest.writes.length
    // 108 is an item of KITE-2: QUEST ids are global, so it must not be reachable through GARDEN-2.
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', tick: ['Lids shut', 108] }), /No checklist item with id 108 on GARDEN-2/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', checklist: '3', rename_checklist: 'Mine' }), /GARDEN-2 has no checklist "3"\. Checklists: Steps \(id 1\), Checks \(id 2\)/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', checklist: '3', add: ['x'] }), /has no checklist "3"/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', tick: ['the'] }), /"the" matches \d items on GARDEN-2 .*use the item id/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', tick: ['Lids shut'], untick: [107] }), /both tick and untick/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', checklist: 'Checks', tick: ['Empty the tins'] }), /No checklist item "Empty the tins" on GARDEN-2 in "Checks"/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', add: [' '] }), /add 1: text missing/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2', tick: Array(201).fill(101) }), /At most 200 item changes/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-2' }), /Nothing to change/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-1', tick: ['x'] }), /GARDEN-1 has no checklist; add makes one/)
    assert.equal(quest.writes.length, before)

    // A position given where an id belongs never matches an item by a digit in its text.
    await tools.call('ticket_checklist', { key: 'GARDEN-4', add: ['Buy 5 hooks', 'Fit 2 shelves'] })
    const n = quest.writes.length
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-4', remove: [5] }), /No checklist item with id 5 on GARDEN-4; ids come from ticket \(not positions\)/)
    await assert.rejects(tools.call('ticket_checklist', { key: 'GARDEN-4', tick: ['2'] }), /No checklist item with id 2/)
    assert.equal(quest.writes.length, n)
    const byText = await tools.call('ticket_checklist', { key: 'GARDEN-4', tick: ['5 hooks'] })
    assert.equal(byText.wrote!.what, 'changed the checklist of GARDEN-4: ticked 1')
  } finally {
    stop()
  }
})

test('ticket_checklist: a board switched off is out of reach, a read-only run refuses, Jira says it has none', async () => {
  const { tools, stop } = await setup({ open: ['garden'] })
  const before = quest.writes.length
  try {
    await assert.rejects(tools.call('ticket_checklist', { key: 'KITE-2', tick: ['Count the spools'] }), (e: Error) => /No board open to sessions holds KITE-/.test(e.message) && !/Kite/.test(e.message))
    await assert.rejects(tools.call('ticket', { key: 'KITE-2' }), /No board open to sessions holds KITE-/)
  } finally {
    stop()
  }
  const ro = await setup({ readonly: true })
  try {
    await assert.rejects(ro.tools.call('ticket_checklist', { key: 'GARDEN-2', tick: [101] }), /read-only/)
  } finally {
    ro.stop()
  }
  assert.equal(quest.writes.length, before)

  const r = new TrackerRegistry({ cacheDir: null, events: { snapshot() {}, refreshing() {}, activity() {} } })
  await r.add(
    new JiraTracker({ id: 'jira', kind: 'jira', name: 'Orbit', site: jira.url, email: 'robin@example.com', board: 7, jql: 'project = ORBIT', backlogJql: null, prefixes: ['ORBIT'] }, 'jira-example-token')
  )
  const jt = new TicketTools({ registry: r, open: async () => new Set(['jira']) })
  try {
    const jw = jira.writes.length
    await assert.rejects(jt.call('ticket_checklist', { key: 'ORBIT-1', tick: ['x'] }), /Orbit is a Jira board, and Jira has no checklists\. Sub-tasks come closest/)
    assert.equal(jira.writes.length, jw)
    assert.equal('checklists' in ((await jt.call('ticket', { key: 'ORBIT-1' })).result as object), false)
  } finally {
    r.stop()
  }
})
