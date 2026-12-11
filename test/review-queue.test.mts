// The review queue and the end-of-day report: the entry rules as pure functions, the diff stats against a real
// git repository, the queue's decisions with their undo against a stub of the sessions, the routes only the app
// may call, the report's data and the manager's part (its batch line, the summary verb, the carried priorities).
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { DaemonEvent, Session, TranscriptItem } from '../shared/protocol.ts'
import {
  entryOf,
  eveningAsk,
  eveningData,
  eveningDue,
  type Footprint,
  footKey,
  hasWork,
  leaves,
  msUntil,
  parseEvening,
  parseReviewSettings,
  patchReviewSettings,
  type ReviewDecision,
  type ReviewSettings,
  settled,
  trimSummary,
  undoable,
  workIn
} from '../shared/review-queue.mts'
import { batchText, stillTrue } from '../shared/manager.mts'
import { managerVerb } from '../shared/manager-auto.mts'
import { type Daily, localDay, planAsk } from '../shared/daily.mts'
import { larpNote, noteTitle } from '../shared/manager-note.mts'

const { footprint, numstat, ReviewQueue } = await import('../daemon/review-queue.mts')

const T0 = Date.parse('2026-12-11T09:00:00Z')
const sess = (o: Partial<Session> = {}): Session =>
  ({ id: 's1', name: 'Fix login', key: null, cwd: tmp, dir: tmp, running: true, status: 'waiting', archived: false, ask: null, results: [], last: null, ...o }) as unknown as Session
const foot = (o: Partial<Footprint> = {}): Footprint => ({ stats: { files: 2, added: 10, removed: 3 }, head: 'abc', pr: null, result: null, edits: 0, ...o })
const tool = (name: string, at = T0 + 1000): TranscriptItem => ({ k: 'tool', id: name, at: new Date(at).toISOString(), name, tool: name, summary: '', args: {} })

test('entry: a settled session with work enters; one that only chatted does not', () => {
  const s = sess()
  assert.equal(entryOf({ s, foot: foot(), base: null, worked: true, queued: false }), 'work')
  // Only chatted: no tool that changes things ran, even with a dirty repository from before.
  assert.equal(entryOf({ s, foot: foot(), base: null, worked: false, queued: false }), null)
  // Worked, but the footprint is the one there before it started (or last accepted).
  assert.equal(entryOf({ s, foot: foot(), base: footKey(foot()), worked: true, queued: false }), null)
  // Ran a tool but left nothing: no diff, no PR, no result.
  assert.equal(entryOf({ s, foot: foot({ stats: { files: 0, added: 0, removed: 0 } }), base: null, worked: true, queued: false }), null)
  // A PR or an attached result counts as work without a diff.
  assert.equal(entryOf({ s, foot: foot({ stats: { files: 0, added: 0, removed: 0 }, pr: '12:open' }), base: null, worked: true, queued: false }), 'work')
  assert.equal(entryOf({ s, foot: foot({ stats: null, result: 'r1' }), base: null, worked: true, queued: false }), 'work')
  // A new result or PR enters without a changing tool (it only read, then attached a result); a known one does not.
  const before = footKey(foot({ stats: null }))
  assert.equal(entryOf({ s, foot: foot({ stats: null, result: 'r1' }), base: before, worked: false, queued: false }), 'work')
  assert.equal(entryOf({ s, foot: foot({ stats: null, pr: '7:open' }), base: before, worked: false, queued: false }), 'work')
  assert.equal(entryOf({ s, foot: foot({ stats: null, pr: '7:merged' }), base: footKey(foot({ stats: null, pr: '7:open' })), worked: false, queued: false }), null)
  // Without a baseline (a session from before the queue), an old PR does not flood the queue.
  assert.equal(entryOf({ s, foot: foot({ stats: null, pr: '7:open' }), base: null, worked: false, queued: false }), null)
  // Outside a repository: its edits count.
  assert.ok(hasWork(foot({ stats: null, edits: 2 })))
  assert.ok(!hasWork(foot({ stats: null, edits: 0 })))
  // It said it is done (archive_self after working).
  assert.equal(entryOf({ s: sess({ archiveAfterTurn: true } as Partial<Session>), foot: foot(), base: footKey(foot()), worked: true, queued: false }), 'done')
  // The archive can land before the queue looks.
  assert.equal(entryOf({ s: sess({ archived: true, running: false, archivedBySelf: 'x' } as Partial<Session>), foot: foot(), base: footKey(foot()), worked: true, queued: false }), 'done')
  assert.equal(entryOf({ s: sess({ archived: true, running: false }), foot: foot(), base: null, worked: true, queued: false }), null)
  // Not settled: working, a prompt, helpers to wait for, the manager, a helper.
  for (const o of [{ status: 'working' }, { ask: { kind: 'question' } }, { waitsOn: { helpers: 1 } }, { agents: 1 }, { manager: true }, { parent: 'lead' }, { running: false }] as Partial<Session>[])
    assert.equal(entryOf({ s: sess(o), foot: foot(), base: null, worked: true, queued: false }), null, JSON.stringify(o))
  assert.equal(entryOf({ s, foot: foot(), base: null, worked: true, queued: true }), null)
  assert.ok(settled(s))
})

test('work: tools that only read or talk to LARP do not count; edits are counted', () => {
  assert.deepEqual(workIn([tool('Read'), tool('Grep'), tool('mcp__larp__attach_result'), tool('TodoWrite')], T0), { worked: false, edits: 0 })
  assert.deepEqual(workIn([tool('Bash')], T0), { worked: true, edits: 0 })
  assert.deepEqual(workIn([tool('Edit'), tool('Write'), tool('Read')], T0), { worked: true, edits: 2 })
  // History from before the daemon started says nothing.
  assert.deepEqual(workIn([tool('Edit', T0 - 10_000)], T0), { worked: false, edits: 0 })
})

test('leaves: archived by the user or back at work; archive_self and wake turns keep the card', () => {
  assert.ok(leaves(undefined))
  assert.ok(leaves(sess({ archived: true })))
  assert.ok(!leaves(sess({ archived: true, archivedBySelf: true } as Partial<Session>)))
  assert.ok(leaves(sess({ status: 'working' })))
  assert.ok(!leaves(sess({ status: 'working', wake: { why: 'task' } } as unknown as Partial<Session>)))
  assert.ok(!leaves(sess()))
})

test('summary: the first three lines of the reply, markdown stripped, capped', () => {
  assert.equal(trimSummary('## Done\n\n- **Fixed** the `login`\n- added tests\n- more\n- even more'), 'Done\nFixed the login\nadded tests')
  assert.equal(trimSummary(''), null)
  assert.ok(trimSummary('x'.repeat(1000))!.length <= 320)
})

test('numstat and footprint against a real repository: base-branch diff plus untracked files', () => {
  assert.deepEqual(numstat('3\t1\ta.txt\n-\t-\timg.png\n'), { files: 2, added: 3, removed: 1 })
  const repo = join(tmp, 'repo')
  mkdirSync(repo, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: repo, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'work')
  writeFileSync(join(repo, 'a.txt'), 'one\nTWO\nthree\n')
  git('commit', '-qam', 'change')
  writeFileSync(join(repo, 'new.txt'), 'n1\nn2\n')
  return footprint(sess({ cwd: repo, dir: repo }), 0).then((f) => {
    assert.deepEqual(f.stats, { files: 2, added: 4, removed: 1 })
    assert.ok(f.head && f.head.length >= 7)
    assert.ok(hasWork(f))
  })
})

/** The queue on a stub of the sessions: what it said, archived, resumed, recorded. */
function rig(settings: Partial<ReviewSettings> = {}) {
  const sessions = new Map<string, Session>()
  const said: { id: string; text: string; o: unknown }[] = []
  const events: DaemonEvent[] = []
  const heard: unknown[] = []
  let menu = false
  let feet: Footprint = foot()
  let now = T0
  let st: ReviewSettings = { archive: false, columns: {}, eveningAt: null, ...settings }
  const asks: { text: string; done: (r: string, at: string) => void }[] = []
  let managerOn = false
  const host = {
    list: () => [...sessions.values()],
    find: (id: string) => sessions.get(id),
    say: (s: Session, text: string, o: unknown) => void said.push({ id: s.id, text, o }),
    menuOnScreen: () => menu,
    rename: (s: Session, _n: unknown, _k: unknown, archived?: boolean) => {
      if (archived !== undefined) Object.assign(s, { archived, running: archived ? false : s.running })
    },
    resume: async (s: Session) => void Object.assign(s, { running: true, status: 'waiting' }),
    cancelSelfArchive: () => {},
    refreshGit: async () => {},
    cli: () => ({ lastReply: async () => ({ text: 'Fixed the login redirect.\nAdded two tests.\nCI is green.\nMore.' }) })
  }
  const q = new ReviewQueue(host as never, (e) => void events.push(e), {
    dir: join(tmp, `review-${Math.random().toString(36).slice(2)}`),
    clock: () => now,
    checkMs: 1,
    settings: async () => st,
    saveSettings: async (n) => void (st = n),
    footprint: async () => feet,
    manager: { on: () => managerOn, hear: (e) => void heard.push(...e), ask: (text, done) => (managerOn ? (asks.push({ text, done }), true) : false), soul: () => false },
    costsToday: async () => ({ usd: 1.25, tokens: 120_000 })
  })
  const add = (o: Partial<Session> = {}): Session => {
    const s = sess(o)
    sessions.set(s.id, s)
    return s
  }
  /** One turn: working (the baseline on the first one), tools, then settled, then the queue's look. */
  const turn = async (s: Session, tools: string[], after: Footprint): Promise<void> => {
    Object.assign(s, { status: 'working' })
    q.observe({ type: 'session', session: s })
    await new Promise((r) => setTimeout(r, 5))
    now += 2000
    q.itemsOf(s, tools.map((t) => tool(t, now)))
    feet = after
    Object.assign(s, { status: 'waiting' })
    await q.check(s.id)
  }
  return {
    q, add, turn, said, events, heard, asks,
    setMenu: (v: boolean) => void (menu = v),
    setFoot: (f: Footprint) => void (feet = f),
    manager: (on: boolean) => void (managerOn = on),
    tick: (ms: number) => void (now += ms)
  }
}

const empty = foot({ stats: { files: 0, added: 0, removed: 0 }, head: 'base' })

test('queue: work enters with stats and summary; chat only does not; the manager hears it when on', async () => {
  const r = rig()
  r.manager(true)
  const a = r.add({ id: 'a' })
  const b = r.add({ id: 'b' })
  r.setFoot(empty)
  await r.turn(b, ['Read', 'mcp__larp__set_status'], empty)
  assert.equal(r.q.items().length, 0)
  await r.turn(a, ['Edit', 'Bash'], foot())
  const [item] = r.q.items()
  assert.equal(item.session, 'a')
  assert.deepEqual(item.stats, { files: 2, added: 10, removed: 3 })
  assert.equal(item.summary, 'Fixed the login redirect.\nAdded two tests.\nCI is green.')
  assert.equal(r.heard.length, 1)
  assert.equal((r.heard[0] as { k: string }).k, 'review')
  assert.ok(r.events.some((e) => e.type === 'review-queue'))
  // A dirty repository before its first turn is not its work.
  const c = r.add({ id: 'c' })
  r.setFoot(foot({ head: 'dirty' }))
  await r.turn(c, ['Bash'], foot({ head: 'dirty' }))
  assert.equal(r.q.items().length, 1)
})

test('queue: Accept archives per setting and records the columns; Undo brings the card and the session back', async () => {
  const r = rig({ archive: true, columns: { demo: 'Done' } })
  const s = r.add({ id: 'a', key: 'ACME-7' })
  r.setFoot(empty)
  await r.turn(s, ['Edit'], foot())
  const { decision, columns } = await r.q.accept(s)
  assert.equal(r.q.items().length, 0)
  assert.equal(s.archived, true)
  assert.deepEqual(columns, { demo: 'Done' })
  assert.ok(undoable(decision))
  // The ticket main moved, recorded for Undo and the report.
  r.q.ticket(decision.id, { ticket: { tracker: 'demo', key: 'ACME-7', from: { statusId: 'ip', name: 'In Progress' }, to: { statusId: 'done', name: 'Done' } } })
  assert.equal(r.q.decisions().at(-1)!.ticket!.to.name, 'Done')
  // The same work does not come back after Accept.
  Object.assign(s, { archived: false, running: true })
  await r.q.check('a')
  assert.equal(r.q.items().length, 0)
  Object.assign(s, { archived: true, running: false })
  const back = await r.q.undo(decision.id)
  assert.ok(back.undone)
  assert.equal(r.q.items().length, 1)
  assert.equal(s.archived, false)
  assert.equal(s.running, true)
  await assert.rejects(r.q.undo(decision.id), /taken back already/)
})

test('queue: Accept without the archive setting leaves the session; no ticket columns without a key', async () => {
  const r = rig({ columns: { demo: 'Done' } })
  const s = r.add({ id: 'a' })
  r.setFoot(empty)
  await r.turn(s, ['Write'], foot())
  const { columns } = await r.q.accept(s)
  assert.equal(s.archived, false)
  assert.deepEqual(columns, {})
})

test('queue: Discard archives; Undo unarchives', async () => {
  const r = rig()
  const s = r.add({ id: 'a' })
  r.setFoot(empty)
  await r.turn(s, ['Edit'], foot())
  const d = r.q.discard(s)
  assert.equal(s.archived, true)
  assert.equal(r.q.items().length, 0)
  await r.q.undo(d.id)
  assert.equal(s.archived, false)
  assert.equal(r.q.items().length, 1)
})

test('queue: Needs work types the comment exactly once, waits while a prompt or menu is up, and the card comes back after the next turn', async () => {
  const r = rig()
  const s = r.add({ id: 'a' })
  r.setFoot(empty)
  await r.turn(s, ['Edit'], foot())
  // A prompt is up: the comment waits.
  Object.assign(s, { ask: { kind: 'permission' } })
  const d = await r.q.again(s, '  Please also handle the expired token case.  ')
  assert.equal(r.said.length, 0)
  assert.equal(d.held, true)
  assert.equal(r.q.held('a'), 'Please also handle the expired token case.')
  assert.equal(r.q.items().length, 0)
  // Undo while it waits: nothing goes in.
  await r.q.undo(d.id)
  assert.equal(r.q.held('a'), null)
  assert.equal(r.q.items().length, 1)
  const d2 = await r.q.again(s, 'Handle the expired token case.')
  r.setMenu(true)
  Object.assign(s, { ask: null })
  r.q.observe({ type: 'session', session: s })
  assert.equal(r.said.length, 0)
  r.setMenu(false)
  r.q.observe({ type: 'session', session: s })
  r.q.observe({ type: 'session', session: s })
  assert.equal(r.said.length, 1)
  assert.deepEqual(r.said[0], { id: 'a', text: 'Handle the expired token case.', o: { unlessAsking: true } })
  assert.ok(!undoable(r.q.decisions().find((x) => x.id === d2.id)!))
  // No re-entry before it worked on it; back once its next turn ends with the work.
  await r.q.check('a')
  assert.equal(r.q.items().length, 0)
  await r.turn(s, ['Edit'], foot({ head: 'def' }))
  assert.equal(r.q.items().length, 1)
  await assert.rejects(r.q.again(s, ' '), /text missing/)
})

test('queue: the manager writes a card summary; a session removed leaves', async () => {
  const r = rig()
  const s = r.add({ id: 'a' })
  r.setFoot(empty)
  await r.turn(s, ['Edit'], foot())
  r.q.note(s, 'Login redirect fixed.\nCheck: sign in with an expired token.')
  assert.equal(r.q.items()[0].note!.text, 'Login redirect fixed.\nCheck: sign in with an expired token.')
  r.q.observe({ type: 'removed', id: 'a' })
  assert.equal(r.q.items().length, 0)
})

test('routes: reads for anyone, every change only from the app', async () => {
  const r = rig()
  const s = r.add({ id: 'a' })
  r.setFoot(empty)
  await r.turn(s, ['Edit'], foot())
  const body = async () => ({ text: 'x' })
  assert.equal((await r.q.http([], 'GET', body, { app: false })).code, 200)
  for (const [rest, m] of [[['a', 'accept'], 'POST'], [['a', 'again'], 'POST'], [['a', 'discard'], 'POST'], [['settings'], 'PUT'], [['decisions', 'x', 'undo'], 'POST'], [['evening'], 'POST']] as [string[], string][])
    assert.equal((await r.q.http(rest, m, body, { app: false })).code, 403, rest.join('/'))
  assert.equal(r.q.items().length, 1)
  const ok = await r.q.http(['a', 'accept'], 'POST', body, { app: true })
  assert.equal(ok.code, 200)
  assert.equal(r.q.items().length, 0)
})

test('settings: parsed and patched; bad values refused', () => {
  assert.deepEqual(parseReviewSettings(undefined), { archive: false, columns: {}, eveningAt: null })
  const p = patchReviewSettings(parseReviewSettings({}), { archive: true, columns: { demo: 'Done' }, eveningAt: '18:30' })
  assert.deepEqual(p, { archive: true, columns: { demo: 'Done' }, eveningAt: '18:30' })
  assert.deepEqual(patchReviewSettings(p, { columns: { demo: null } }).columns, {})
  assert.throws(() => patchReviewSettings(p, { eveningAt: '25:00' }))
})

test('evening: data from sessions, decisions and tickets; due once a day', () => {
  const now = Date.parse('2026-12-11T17:00:00')
  const iso = new Date(now - 3600_000).toISOString()
  const d: ReviewDecision = { id: 'd1', at: iso, session: 'a', name: 'Fix login', key: 'ACME-7', action: 'accept', item: { session: 'a', at: iso, why: 'work', stats: null, summary: null, note: null, foot: 'k' }, base: null, archived: true, wasRunning: true, ticket: { tracker: 'demo', key: 'ACME-7', from: { statusId: 'ip', name: 'In Progress' }, to: { statusId: 'done', name: 'Done' } } }
  const sessions = [
    sess({ id: 'a', key: 'ACME-7', archived: true }),
    sess({ id: 'b', name: 'Docs', pr: { number: 9, url: 'u', state: 'merged', mergedAt: iso, title: 'Docs: setup' } }),
    sess({ id: 'c', name: 'Report', status: 'working' }),
    sess({ id: 'd', name: 'Ask', ask: { kind: 'question', title: 'Which plan?' } } as unknown as Partial<Session>),
    sess({ id: 'e', name: 'Queued' }),
    sess({ id: 'm', name: 'Manager', manager: true } as Partial<Session>)
  ]
  const e = eveningData({ now, sessions, queue: [{ session: 'e', at: iso, why: 'work', stats: null, summary: null, note: null, foot: 'k' }], decisions: [d], tickets: [{ tracker: 'demo', key: 'ACME-9', summary: 'Moved by hand', status: 'Done', category: 'done', updated: iso }] })
  assert.deepEqual(e.done.accepted.map((x) => x.id), ['a'])
  assert.deepEqual(e.done.merged.map((x) => x.number), [9])
  assert.deepEqual(e.done.tickets.map((t) => [t.key, t.by]), [['ACME-7', 'larp'], ['ACME-9', 'board']])
  assert.deepEqual(e.open.running.map((x) => x.id), ['c'])
  assert.deepEqual(e.open.waiting.map((x) => x.id).sort(), ['b', 'd'])
  assert.deepEqual(e.review.map((x) => x.id), ['e'])
  const ask = eveningAsk({ ...e, cost: { usd: 2, tokens: 1 }, summary: null, summaryState: 'none' })
  assert.ok(ask.startsWith('[larp manager]'))
  assert.match(ask, /accepted "ACME-7 Fix login"/)
  assert.match(ask, /Spent today: about \$2\.00/)
  const s = parseEvening('Summary: Login fixed, docs merged.\n\n1. Review Queued: waits since noon\n2. Answer Ask: blocks it\n3. Start ACME-10: next\n4. extra', iso)
  assert.equal(s.text, 'Login fixed, docs merged.')
  assert.deepEqual(s.priorities.map((p) => p.text), ['Review Queued', 'Answer Ask', 'Start ACME-10'])
  assert.equal(parseEvening('just words', iso).text, 'just words')
  assert.ok(eveningDue('16:00', now, null))
  assert.ok(!eveningDue('16:00', now, '2026-12-11'))
  assert.ok(!eveningDue('18:00', now, null))
  assert.ok(!eveningDue(null, now, null))
  assert.equal(msUntil('18:00', now), 3600_000)
})

test('evening report: one manager turn with it on, none off; priorities feed the next plan', async () => {
  const r = rig()
  const off = await r.q.eveningReport([])
  assert.equal(off.summaryState, 'off')
  assert.equal(off.cost!.usd, 1.25)
  assert.equal(r.asks.length, 0)
  r.manager(true)
  const on = await r.q.eveningReport([])
  assert.equal(on.summaryState, 'asked')
  assert.equal(r.asks.length, 1)
  // Opened again while it writes: no second turn.
  await r.q.eveningReport([])
  assert.equal(r.asks.length, 1)
  r.asks[0].done('Summary: A good day.\n1. Ship it: ready\n2. Write docs: missing\n3. Rest: earned', new Date(T0).toISOString())
  const got = r.q.eveningNow()!
  assert.equal(got.summary!.text, 'A good day.')
  await new Promise((res) => setTimeout(res, 20))
  // Cached for the day: opening it again costs nothing.
  await r.q.eveningReport([])
  assert.equal(r.asks.length, 1)
  // Regenerate asks once more.
  await r.q.eveningSummary()
  assert.equal(r.asks.length, 2)
  assert.deepEqual(await r.q.priorities(got.day), [])
  // The newest earlier report counts (Friday's on Monday).
  const later = localDay(Date.parse(`${got.day}T12:00:00`) + 3 * 86_400_000)
  const pri = await r.q.priorities(later)
  assert.deepEqual(pri.map((p) => p.text), ['Ship it', 'Write docs', 'Rest'])
  const daily: Daily = { day: '2026-12-12', builtAt: '', yesterday: { day: got.day, groups: [], tickets: [] }, today: { inbox: [], waiting: [], prs: [], stuck: [], tickets: [] }, plan: null, planState: 'none', carried: pri }
  assert.match(planAsk(daily), /Priorities the user set for today last evening:\n1\. Ship it: ready/)
})

test('manager: the review line in a batch, the summary verb, and a card back at work drops out', () => {
  const s = sess({ id: 'a' })
  const e = { id: 'a', k: 'review' as const, at: T0, text: '2 files +10 −3' }
  assert.match(batchText([e], () => s, null), /is in the user's review queue: 2 files \+10 −3\. Only the user accepts it or sends it back\./)
  assert.ok(stillTrue(e, s))
  assert.ok(!stillTrue(e, sess({ id: 'a', status: 'working' })))
  assert.deepEqual(managerVerb('summary'), { verb: 'summary' })
  assert.ok('refused' in managerVerb('accept'))
})

test('footprint: a session committing on the base branch is diffed against where it started', async () => {
  const repo = join(tmp, 'onmain')
  mkdirSync(repo, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  const start = git('rev-parse', 'HEAD')
  writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n')
  git('commit', '-qam', 'more')
  const s = sess({ cwd: repo, dir: repo })
  assert.equal((await footprint(s, 0)).stats!.files, 0)
  assert.deepEqual((await footprint(s, 0, start)).stats, { files: 1, added: 1, removed: 0 })
})

test('queue: a helper comes in when its lead verifies it, and stays when the lead archives it', async () => {
  const r = rig()
  const h = r.add({ id: 'h', parent: 'lead' } as Partial<Session>)
  r.q.observe({ type: 'session', session: h })
  await new Promise((res) => setTimeout(res, 5))
  assert.equal(r.q.items().length, 0)
  Object.assign(h, { verified: { at: new Date(T0).toISOString(), evidence: 'PR #12 merged, CI green' } })
  r.q.observe({ type: 'session', session: h })
  await new Promise((res) => setTimeout(res, 5))
  assert.equal(r.q.items()[0].why, 'verified')
  assert.equal(r.q.items()[0].summary, 'PR #12 merged, CI green')
  Object.assign(h, { archived: true, running: false })
  r.q.observe({ type: 'session', session: h })
  assert.equal(r.q.items().length, 1)
  r.q.observe({ type: 'session', session: h })
  await new Promise((res) => setTimeout(res, 5))
  assert.equal(r.q.items().length, 1)
})

test('queue: archive_self after work enters even when the archive landed first', async () => {
  const r = rig()
  const s = r.add({ id: 'a' })
  r.setFoot(empty)
  await r.turn(s, ['Bash'], empty)
  assert.equal(r.q.items().length, 0)
  Object.assign(s, { archived: true, running: false, archivedBySelf: new Date(T0).toISOString() })
  await r.q.check('a')
  assert.equal(r.q.items()[0]?.why, 'done')
})

test('manager chat: the review line and the evening ask read back as LARP notes', () => {
  const id = '0f3c9a52-1d2e-4b7a-9c11-5e6f7a8b9c0d'
  const s = sess({ id, name: 'Fix login', key: 'ACME-7' })
  const batch = batchText([{ id, k: 'review', at: T0, text: 'finished work (2 files +10 −3)' }], () => s, null)
  const note = larpNote(batch)
  assert.ok(note, batch)
  const ev = note!.parts[0].events[0]
  assert.equal(ev.k, 'review')
  assert.equal(ev.detail, 'finished work (2 files +10 −3)')
  assert.equal(ev.session, id)
  const e = eveningData({ now: T0, sessions: [], queue: [], decisions: [], tickets: [] })
  const ask = larpNote(eveningAsk({ ...e, cost: null, summary: null, summaryState: 'none' }))
  assert.ok(ask)
  assert.equal(noteTitle(ask!), 'Asked for the end-of-day summary')
})
