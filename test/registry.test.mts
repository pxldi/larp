// Several trackers side by side in the registry, with fake trackers.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Activity, BoardData, Issue, Snapshot, Tracker } from '../shared/board.ts'
import { TrackerRegistry } from '../src/main/board/registry.mts'

const root = mkdtempSync(join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), 'wusel-reg-'))
after(() => rmSync(root, { recursive: true, force: true }))

const issue = (key: string, extra: Partial<Issue> = {}): Issue => ({
  key,
  summary: `Ticket ${key}`,
  statusId: '1',
  statusName: 'Open',
  statusCategory: 'new',
  type: 'Task',
  priority: null,
  parent: null,
  points: null,
  labels: [],
  updated: '2026-12-01T10:00:00.000Z',
  descriptionHtml: null,
  inSprint: true,
  subtask: false,
  assignee: null,
  mine: true,
  typeIcon: null,
  priorityIcon: null,
  avatar: null,
  ...extra
})

/** A tracker whose board is whatever `board` holds; `fail` makes the next fetch throw, `gate` holds it. */
class Fake implements Tracker {
  kind = 'fake'
  name: string
  site = 'https://fake.example'
  issueUrl = 'https://fake.example/t/{key}'
  capabilities = { confluence: false }
  prefixes: string[]
  fetches = 0
  board: Issue[]
  fail: string | null = null
  gate: Promise<void> | null = null
  events: Activity[] = []
  id: string
  constructor(id: string, prefixes: string[], board: Issue[]) {
    this.id = id
    this.name = id
    this.prefixes = prefixes
    this.board = board
  }
  async snapshot(): Promise<BoardData> {
    this.fetches++
    if (this.gate) await this.gate
    if (this.fail) throw new Error(this.fail)
    return { site: this.site, boardName: this.id, columns: [], sprint: null, issues: this.board, subtasks: [], icons: {}, fetchedAt: new Date().toISOString() }
  }
  async activity(key: string): Promise<Activity[]> {
    return this.events.filter((e) => e.key === key)
  }
  issue = async (key: string) => ({ issue: issue(key), icons: {} })
  transition = async (key: string, statusId: string) => issue(key, { statusId })
  comments = async () => []
  addComment = async () => ({ id: '1', author: 'me', mine: true, avatar: null, created: '', html: '' })
  createSubtask = async (parent: string, summary: string) => issue(`${parent}9`, { summary, subtask: true })
  assignable = async () => []
  assign = async (key: string) => issue(key, { assignee: 'Kim' })
}

function registry(cacheDir: string | null = null) {
  const log: string[] = []
  const activity: Record<string, Activity[]> = {}
  const r = new TrackerRegistry({
    cacheDir,
    events: {
      snapshot: (id, s) => log.push(`snapshot ${id} ${s.tracker} ${s.issues.length}`),
      refreshing: (id, busy) => log.push(`refreshing ${id} ${busy}`),
      activity: (id, events) => (activity[id] = [...(activity[id] ?? []), ...events])
    }
  })
  return { r, log, activity }
}

test('two trackers run side by side, each board stamped with its id', async () => {
  const { r, log } = registry()
  await r.add(new Fake('jira', ['PROJ'], [issue('PROJ-1'), issue('PROJ-2')]))
  await r.add(new Fake('schnipsel', ['DD'], [issue('DD-1')]))
  assert.deepEqual(r.ids(), ['jira', 'schnipsel'])
  const res = await r.refreshAll()
  assert.ok(res.every((x) => x.status === 'fulfilled'))
  assert.equal(r.last('jira')?.tracker, 'jira')
  assert.equal(r.last('schnipsel')?.issues[0].key, 'DD-1')
  assert.ok(log.includes('snapshot jira jira 2'))
  assert.ok(log.includes('snapshot schnipsel schnipsel 1'))
  await assert.rejects(r.add(new Fake('jira', [], [])), /Two trackers/)
  assert.throws(() => r.get('nope'), /Unknown tracker/)
})

test('one failing or hanging tracker does not hold up the other', async () => {
  const { r } = registry()
  const broken = new Fake('jira', ['PROJ'], [])
  broken.fail = 'Jira 401'
  let open!: () => void
  const slow = new Fake('slow', ['SLOW'], [issue('SLOW-1')])
  slow.gate = new Promise((ok) => (open = ok))
  const fine = new Fake('schnipsel', ['DD'], [issue('DD-1')])
  for (const t of [broken, slow, fine]) await r.add(t)
  const all = r.refreshAll()
  // The good board is there while the slow one still waits.
  await r.refresh('schnipsel')
  assert.equal(r.last('schnipsel')?.issues.length, 1)
  assert.equal(r.last('slow'), null)
  open()
  const res = await all
  assert.equal(res[0].status, 'rejected')
  assert.match(String((res[0] as PromiseRejectedResult).reason), /Jira 401/)
  assert.equal(res[1].status, 'fulfilled')
  assert.equal(r.last('jira'), null)
})

test('a fetch in flight is shared, not repeated', async () => {
  const { r } = registry()
  const t = new Fake('jira', ['PROJ'], [issue('PROJ-1')])
  let open!: () => void
  t.gate = new Promise((ok) => (open = ok))
  await r.add(t)
  const a = r.refresh('jira')
  const b = r.refresh('jira')
  open()
  assert.equal(await a, await b)
  assert.equal(t.fetches, 1)
})

test('keys find their tracker by configured and seen prefixes', async () => {
  const { r } = registry()
  await r.add(new Fake('jira', ['PROJ'], [issue('PROJ-1', { parent: { key: 'EPIC-3', summary: 'Epic' } }), issue('OPS-4')]))
  await r.add(new Fake('schnipsel', ['DD'], []))
  assert.equal(r.route('OPS-4'), null) // not seen before the first board
  await r.refreshAll()
  assert.deepEqual(r.info()[0].prefixes, ['PROJ', 'EPIC', 'OPS'])
  assert.equal(r.route('OPS-4'), 'jira')
  assert.equal(r.route('EPIC-3'), 'jira')
  assert.equal(r.route('DD-77'), 'schnipsel')
  assert.equal(r.route('XYZ-1'), null)
  assert.equal(r.find('OPS-4')?.tracker, 'jira')
})

test('changed tickets land in the board and in its cache; caches stay apart', async () => {
  const dir = join(root, 'cache')
  const { r } = registry(dir)
  await r.add(new Fake('jira', ['PROJ'], [issue('PROJ-1')]))
  await r.add(new Fake('schnipsel', ['DD'], [issue('DD-1')]))
  await r.refreshAll()
  const back = r.update('jira', issue('PROJ-1', { statusId: '4', inSprint: false }))
  assert.equal(back.inSprint, true, 'the board knows PROJ-1 is in the sprint')
  r.addSubtask('jira', issue('PROJ-9', { subtask: true }))
  await r.flush()
  const cached = JSON.parse(readFileSync(join(dir, 'jira.json'), 'utf8')) as Snapshot
  assert.equal(cached.issues[0].statusId, '4')
  assert.equal(cached.subtasks[0].key, 'PROJ-9')
  assert.equal((JSON.parse(readFileSync(join(dir, 'schnipsel.json'), 'utf8')) as Snapshot).issues[0].key, 'DD-1')

  // A new registry starts from the cache, before any fetch.
  const again = registry(dir)
  await again.r.add(new Fake('jira', ['PROJ'], []))
  assert.equal(again.r.last('jira')?.issues[0].statusId, '4')
})

test('old caches get the fields that came later', async () => {
  const dir = join(root, 'old')
  const { r } = registry(dir)
  const old = { site: 'x', boardName: 'b', columns: [], sprint: null, issues: [{ key: 'PROJ-1', summary: 's', updated: '' }], fetchedAt: '' }
  const { mkdirSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'jira.json'), JSON.stringify(old))
  await r.add(new Fake('jira', ['PROJ'], []))
  const s = r.last('jira')!
  assert.equal(s.tracker, 'jira')
  assert.deepEqual(s.subtasks, [])
  assert.equal(s.issues[0].inSprint, true)
  assert.equal(s.issues[0].mine, true)
})

test('activity: new cards of mine and what others did on changed ones', async () => {
  const { r, activity } = registry()
  const t = new Fake('jira', ['PROJ'], [issue('PROJ-1')])
  await r.add(t)
  await r.refresh('jira')
  t.board = [issue('PROJ-1', { updated: '2026-12-02T10:00:00.000Z' }), issue('PROJ-2'), issue('PROJ-3', { mine: false })]
  t.events = [{ key: 'PROJ-1', summary: 's', who: 'Sam', kind: 'comment', text: 'hi', at: '' }]
  await r.refresh('jira')
  await new Promise((ok) => setTimeout(ok, 20))
  const kinds = activity.jira.map((e) => `${e.key} ${e.kind} ${e.who}`).sort()
  assert.deepEqual(kinds, ['PROJ-1 comment Sam', 'PROJ-2 new jira'])
})

test('a tracker that pushes changes gets fetched again', async () => {
  const { r } = registry()
  const t = new Fake('schnipsel', ['DD'], [issue('DD-1')])
  let changed!: () => void
  let stopped = false
  Object.assign(t, {
    watch: (cb: () => void) => {
      changed = cb
      return () => (stopped = true)
    }
  })
  await r.add(t)
  changed()
  await new Promise((ok) => setTimeout(ok, 20))
  assert.equal(t.fetches, 1)
  assert.equal(r.last('schnipsel')?.issues[0].key, 'DD-1')
  r.stop()
  assert.ok(stopped)
})

test('a removed tracker is gone and stops watching; the others stay', async () => {
  const { r } = registry()
  const t = new Fake('schnipsel', ['DD'], [issue('DD-1')])
  let stopped = false
  Object.assign(t, { watch: () => () => (stopped = true) })
  await r.add(new Fake('jira', ['PROJ'], []))
  await r.add(t)
  r.remove('schnipsel')
  assert.ok(stopped)
  assert.deepEqual(r.ids(), ['jira'])
  assert.equal(r.route('DD-1'), null)
  r.remove('nope')
  // The id is free again for a board added later.
  await r.add(new Fake('schnipsel', ['DD'], []))
  assert.deepEqual(r.ids(), ['jira', 'schnipsel'])
})
