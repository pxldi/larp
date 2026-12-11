// The Daily overview (shared/daily.mts, daemon/daily.mts): the yesterday window, turns from a transcript, grouping
// by project, ticket order, commits from git, and the plan's ask and answer.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rmSync } from 'node:fs'
import type { Session } from '../shared/protocol.ts'
import { type Daily, type DailyTicket, dayWindow, groupByProject, parsePlan, planAsk, planDue, sortTickets, ticketsDone, ticketsOpen, turnsIn } from '../shared/daily.mts'
import { DailyData } from '../daemon/daily.mts'

after(() => rmSync(tmp, { recursive: true, force: true }))

// A Thursday at 09:30 local time.
const NOW = new Date(2026, 11, 10, 9, 30).getTime()
const Y = (h: number, m = 0): string => new Date(2026, 11, 9, h, m).toISOString()

test('the window is yesterday from local midnight to midnight', () => {
  const w = dayWindow(NOW)
  assert.equal(w.day, '2026-12-10')
  assert.equal(w.yesterday, '2026-12-09')
  assert.equal(w.from, new Date(2026, 11, 9).getTime())
  assert.equal(w.to, new Date(2026, 11, 10).getTime())
  // Just after midnight it is already the new day.
  assert.equal(dayWindow(new Date(2026, 11, 11, 0, 1).getTime()).yesterday, '2026-12-10')
})

const line = (type: string, at: string, content: unknown, extra: Record<string, unknown> = {}): string => JSON.stringify({ type, timestamp: at, message: { role: type, content }, ...extra })

test('turns: prompts in the window count, tool results, notes and agents do not; the last reply is its first line', () => {
  const w = dayWindow(NOW)
  const lines = [
    line('user', new Date(2026, 11, 8, 23, 59).toISOString(), 'the day before'),
    line('user', Y(9), 'Fix the cart total'),
    line('assistant', Y(9, 1), [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }]),
    line('user', Y(9, 2), [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]),
    line('user', Y(9, 3), '<task-notification>done</task-notification>'),
    line('assistant', Y(9, 4), [{ type: 'text', text: 'Fixed the rounding.\nAll 84 tests pass.' }]),
    line('user', Y(14), [{ type: 'text', text: 'Now open a PR' }]),
    line('assistant', Y(14, 5), [{ type: 'text', text: 'Opened PR #41.' }]),
    line('assistant', Y(15), [{ type: 'text', text: 'an agent' }], { isSidechain: true }),
    line('user', new Date(2026, 11, 10, 8).toISOString(), 'today already'),
    'not json'
  ]
  assert.deepEqual(turnsIn(lines, w.from, w.to), { turns: 2, last: 'Opened PR #41.' })
})

test('groups follow the sidebar order of projects, Other last, empty ones left out', () => {
  const projects = [
    { id: 'p2', name: 'ACME Web' },
    { id: 'p1', name: 'ACME API' },
    { id: 'p3', name: 'Empty' }
  ]
  const g = groupByProject(
    [
      { project: 'p1', v: 'a' },
      { project: null, v: 'b' },
      { project: 'p2', v: 'c' },
      { project: 'gone', v: 'd' },
      { project: 'p1', v: 'e' }
    ],
    projects
  )
  assert.deepEqual(
    g.map((x) => [x.name, x.items.map((i) => i.v)]),
    [
      ['ACME Web', ['c']],
      ['ACME API', ['a', 'e']],
      ['Other', ['b', 'd']]
    ]
  )
})

const tk = (key: string, over: Partial<DailyTicket> = {}): DailyTicket => ({ tracker: 'demo', key, summary: key, status: 'To Do', category: 'new', priority: 'Medium', updated: Y(10), mine: true, ...over })

test('tickets: in progress first, then priority, then the latest update; yesterday means done or review then', () => {
  const list = [
    tk('ACME-1', { priority: 'Low' }),
    tk('ACME-2', { priority: 'Highest' }),
    tk('ACME-3', { category: 'indeterminate', status: 'In Progress', priority: 'Low' }),
    tk('ACME-4', { priority: 'Highest', updated: Y(12) }),
    tk('ACME-5', { priority: null })
  ]
  assert.deepEqual(sortTickets(list).map((t) => t.key), ['ACME-3', 'ACME-4', 'ACME-2', 'ACME-1', 'ACME-5'])
  const w = dayWindow(NOW)
  const all = [
    ...list,
    tk('ACME-6', { category: 'done', status: 'Done' }),
    tk('ACME-7', { category: 'indeterminate', status: 'In Review' }),
    tk('ACME-8', { category: 'done', status: 'Done', updated: new Date(2026, 11, 8, 12).toISOString() }),
    tk('ACME-9', { mine: false })
  ]
  assert.deepEqual(ticketsDone(all, w.from, w.to).map((t) => t.key), ['ACME-6', 'ACME-7'])
  assert.deepEqual(ticketsOpen(all).map((t) => t.key), ['ACME-3', 'ACME-4', 'ACME-2', 'ACME-1', 'ACME-5'], 'mine, not done, not in review')
})

test('plan: asked once a day with the manager on, again only on Regenerate, never twice at once', () => {
  const plan = { items: [{ text: 'x', why: 'y' }], raw: null, at: '' }
  assert.equal(planDue({ on: true, plan: null, asked: false, force: false }), true)
  assert.equal(planDue({ on: true, plan, asked: false, force: false }), false, 'kept for the day')
  assert.equal(planDue({ on: true, plan, asked: false, force: true }), true, 'Regenerate')
  assert.equal(planDue({ on: true, plan: null, asked: true, force: true }), false, 'one ask out at a time')
  assert.equal(planDue({ on: false, plan: null, asked: false, force: true }), false, 'off: no turn')
  const p = parsePlan('1. Answer the Bash prompt in "Fix cart rounding": it blocks the release\n2. **Review PR #42** - CI is green\n- Start ACME-107: moved to Planned', 'at')
  assert.deepEqual(p.items, [
    { text: 'Answer the Bash prompt in "Fix cart rounding"', why: 'it blocks the release' },
    { text: 'Review PR #42', why: 'CI is green' },
    { text: 'Start ACME-107', why: 'moved to Planned' }
  ])
  assert.deepEqual(parsePlan('Nothing pressing today.', 'at'), { items: [], raw: 'Nothing pressing today.', at: 'at' })
})

test('data: yesterday per project with turns, helpers, PRs and commits; today waits, PRs and tickets', async () => {
  const repo = join(tmp, 'acme-api')
  mkdirSync(repo, { recursive: true })
  const g = (args: string[], env: Record<string, string> = {}) => execFileSync('git', ['-C', repo, ...args], { env: { ...process.env, ...env } })
  g(['init', '-q', '-b', 'main'])
  g(['config', 'user.email', 'dev@example.com'])
  g(['config', 'user.name', 'Dev'])
  const commit = (msg: string, at: string, email = 'dev@example.com') => {
    // No colon in the name: Windows file names cannot have one.
    writeFileSync(join(repo, `${msg.length}-${at.replace(/:/g, '')}.txt`), msg)
    g(['add', '-A'])
    g(['-c', `user.email=${email}`, 'commit', '-qm', msg], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at })
  }
  commit('Before yesterday', new Date(2026, 11, 8, 18).toISOString())
  commit('Fix the rounding', Y(10))
  commit('Someone else', Y(11), 'other@example.com')
  commit('Add the PR template', Y(16))
  commit('This morning', new Date(2026, 11, 10, 8).toISOString())

  const tdir = join(tmp, 't')
  mkdirSync(tdir, { recursive: true })
  const tr = (id: string, lines: string[], mtime = NOW): string => {
    const p = join(tdir, `${id}.jsonl`)
    writeFileSync(p, lines.join('\n') + '\n')
    utimesSync(p, mtime / 1000, mtime / 1000)
    return p
  }
  const paths: Record<string, string> = {
    a: tr('a', [line('user', Y(9), 'Fix the cart'), line('assistant', Y(9, 5), [{ type: 'text', text: 'Fixed.' }])]),
    h: tr('h', [line('user', Y(11), 'Check the totals'), line('assistant', Y(11, 2), [{ type: 'text', text: 'Totals fine.' }])]),
    old: tr('old', [line('user', new Date(2026, 11, 1).toISOString(), 'old')], new Date(2026, 11, 1).getTime()),
    w: tr('w', [line('user', Y(13), 'Docs'), line('assistant', Y(13, 1), [{ type: 'text', text: 'Docs done.' }])])
  }
  const sess = (o: Partial<Session> & { id: string }): Session =>
    ({ name: o.id, key: null, dir: repo, status: 'waiting', running: true, archived: false, createdAt: '', ask: null, ...o }) as Session
  const list = [
    sess({ id: 'a', name: 'Fix cart rounding', repo, pr: { number: 41, url: 'u41', state: 'open', title: 'Fix cart rounding', createdAt: Y(14), ci: { state: 'failed', failing: ['lint'] } } }),
    sess({ id: 'h', name: 'Check totals', parent: 'a', running: false }),
    sess({ id: 'old', name: 'Old work', pr: { number: 30, url: 'u30', state: 'merged', mergedAt: Y(17) } }),
    sess({ id: 'w', name: 'Write docs', dir: join(tmp, 'docs'), stuck: { k: 'quiet', text: 'working, nothing new for 15+ min', since: '' }, status: 'working' }),
    sess({ id: 'q', name: 'Ask me', ask: { title: 'Bash command', question: 'Do you want to proceed?', detail: null }, status: 'attention' }),
    sess({ id: 'm', name: 'Manager', manager: true })
  ]
  const data = new DailyData({ list: () => list, transcriptPath: (s) => paths[s.id] ?? null }, () => [{ id: 'p1', name: 'ACME API', color: 'blue', folders: [repo], order: 0 }], () => NOW)
  const d = await data.build([tk('ACME-3', { category: 'indeterminate', status: 'In Progress' }), tk('ACME-6', { category: 'done', status: 'Done' })])
  assert.equal(d.day, '2026-12-10')
  assert.deepEqual(d.yesterday.groups.map((x) => x.name), ['ACME API', 'Other'])
  const api = d.yesterday.groups[0]
  assert.deepEqual(api.sessions.map((s) => [s.name, s.turns, s.last]), [['Fix cart rounding', 1, 'Fixed.']])
  assert.deepEqual(api.helpers.map((s) => s.name), ['Check totals'])
  assert.deepEqual(api.prs.map((p) => [p.number, p.did]), [[41, 'opened'], [30, 'merged']])
  assert.deepEqual(api.commits.map((c) => c.subject).sort(), ['Add the PR template', 'Fix the rounding'], 'mine, yesterday only')
  assert.deepEqual(d.yesterday.groups[1].sessions.map((s) => s.name), ['Write docs'])
  assert.deepEqual(d.yesterday.tickets.map((t) => t.key), ['ACME-6'])
  assert.deepEqual(d.today.inbox.map((i) => i.id), ['q'])
  assert.deepEqual(d.today.waiting.map((s) => s.id), ['a', 'old'], 'not the manager, a helper or one at a prompt')
  assert.deepEqual(d.today.prs.map((p) => [p.number, p.ci?.state]), [[41, 'failed']])
  assert.deepEqual(d.today.stuck.map((s) => s.id), ['w'])
  assert.deepEqual(d.today.tickets.map((t) => t.key), ['ACME-3'])
  // The ask carries the data, and nothing else is asked of it.
  const ask = planAsk({ ...d, plan: null, planState: 'none' } as Daily)
  assert.match(ask, /3 to 5 items/)
  assert.match(ask, /PR #41 of "Fix cart rounding" is open, CI failed \(lint\)/)
  assert.match(ask, /"Ask me" waits at a prompt: Bash command/)
  assert.match(ask, /ACME API: 1 session \("Fix cart rounding"\); PRs #41 opened, #30 merged; 2 commits/)
})
