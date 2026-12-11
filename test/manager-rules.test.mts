// The manager's step 2 in pure logic (shared/manager.mts, shared/costs.mts, daemon/git.mts ciOf): CI and board events
// and how they batch, the standing rules (off by default, once each), the away brief's trigger, the CI poll's
// back-off and the cost sums.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import {
  archiveDue,
  awayDue,
  awayText,
  Batcher,
  batchText,
  boardDiff,
  boardEvent,
  ciGap,
  CI_BASE_MS,
  CI_IDLE_MAX_MS,
  CI_PENDING_MAX_MS,
  eventsOf,
  MANAGER_DEFAULTS,
  nudgeDue,
  parseManagerConfig,
  patchManagerConfig,
  snapOf,
  stillTrue,
  ticketStartDue
} from '../shared/manager.mts'
import { addUsage, budgetsPassed, dayOf, priceOf, usageOf, usdOf, zero } from '../shared/costs.mts'
import { ciOf, toPullRequest } from '../daemon/git.mts'

const sess = (over: Partial<Session> = {}): Session =>
  ({ id: 's1', name: 'Fix login', key: null, dir: '/r', status: 'waiting', running: true, archived: false, createdAt: '', ask: null, ...over }) as Session
const pr = (ci: 'passed' | 'failed' | 'pending' | null, failing: string[] = []): Session['pr'] => ({ number: 7, url: 'u', state: 'open', ...(ci ? { ci: { state: ci, failing } } : {}) })

test('settings: every rule off by default, away after 20 min, no budgets; patches check what they get', () => {
  const c = parseManagerConfig(undefined)
  assert.deepEqual(c.rules, { archiveMerged: false, nudgeStuck: false, ticketStart: false })
  assert.equal(c.awayMin, 20)
  assert.equal(c.ticketColumn, '')
  assert.deepEqual(c.budgets, {})
  assert.deepEqual(parseManagerConfig({ rules: { archiveMerged: 'yes', nudgeStuck: true, bogus: true } }).rules, { archiveMerged: false, nudgeStuck: true, ticketStart: false })
  const on = patchManagerConfig(MANAGER_DEFAULTS, { rules: { ticketStart: true }, ticketColumn: ' Ready ', budgets: { p1: 5 } })
  assert.equal(on.rules.ticketStart, true)
  assert.equal(on.rules.archiveMerged, false)
  assert.equal(on.ticketColumn, 'Ready')
  assert.deepEqual(on.budgets, { p1: 5 })
  assert.deepEqual(patchManagerConfig(on, { budgets: { p1: 0 } }).budgets, {})
  assert.throws(() => patchManagerConfig(MANAGER_DEFAULTS, { rules: { merge: true } }), /no rule merge/)
  assert.throws(() => patchManagerConfig(MANAGER_DEFAULTS, { budgets: { p1: -1 } }), /dollars/)
})

test('CI: the first reading is not news; red, then green, add up to one line in one batch', () => {
  const s = sess({ pr: pr(null) })
  // First reading after a start or a new PR: nothing.
  const first = snapOf(s)
  s.pr = pr('passed')
  assert.deepEqual(eventsOf(first, s, 1), [])
  // Pending, then failed: news.
  const p1 = snapOf({ ...s, pr: pr('pending') })
  s.pr = pr('failed', ['lint', 'test'])
  const red = eventsOf(p1, s, 10)
  assert.deepEqual(red.map((e) => [e.k, e.text]), [['ci', 'CI failed: lint, test']])
  const p2 = snapOf(s)
  s.pr = pr('pending')
  assert.deepEqual(eventsOf(p2, s, 20), [], 'a re-run starting is not news')
  const p3 = snapOf(s)
  s.pr = pr('passed')
  const green = eventsOf(p3, s, 30)
  assert.deepEqual(green.map((e) => e.text), ['CI green'])
  const b = new Batcher(1000, 0)
  b.add(red)
  b.add(green)
  const out = b.take((e) => stillTrue(e, s), 40)
  assert.equal(out.length, 1)
  assert.match(batchText(out, () => s, null), /"Fix login" \(s1\): CI failed: lint, test, then CI green/)
})

test('ciOf: running is pending, any failure fails, skipped passes, a manual check holds nothing', () => {
  assert.equal(ciOf([]), null)
  assert.deepEqual(ciOf([{ name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'b', status: 'IN_PROGRESS' }]), { state: 'pending', failing: [] })
  assert.deepEqual(ciOf([{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }, { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }]), { state: 'failed', failing: ['test'] })
  assert.deepEqual(ciOf([{ name: 'a', status: 'COMPLETED', conclusion: 'SKIPPED' }, { context: 'ci/x', state: 'SUCCESS' }]), { state: 'passed', failing: [] })
  assert.deepEqual(ciOf([{ name: 'deploy', status: 'WAITING' }, { name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }]), { state: 'passed', failing: [] })
  assert.deepEqual(toPullRequest({ number: 3, url: 'u', state: 'OPEN', statusCheckRollup: [{ name: 'a', status: 'COMPLETED', conclusion: 'FAILURE' }] }), { number: 3, url: 'u', state: 'open', ci: { state: 'failed', failing: ['a'] } })
  assert.deepEqual(toPullRequest({ number: 3, url: 'u', state: 'MERGED' }), { number: 3, url: 'u', state: 'merged' })
})

test('the CI poll asks every minute after a change and backs off while nothing changes, less far while checks run', () => {
  assert.equal(ciGap(null, false, false), CI_BASE_MS)
  assert.equal(ciGap(CI_BASE_MS, false, false), 2 * CI_BASE_MS)
  let g = CI_BASE_MS
  for (let i = 0; i < 10; i++) g = ciGap(g, false, false)
  assert.equal(g, CI_IDLE_MAX_MS)
  g = CI_BASE_MS
  for (let i = 0; i < 10; i++) g = ciGap(g, false, true)
  assert.equal(g, CI_PENDING_MAX_MS)
  assert.equal(ciGap(CI_IDLE_MAX_MS, true, false), CI_BASE_MS)
})

const board = (issues: { key: string; statusId: string; assignee?: string | null }[]) => ({
  tracker: 'demo',
  columns: [
    { name: 'To do', statusIds: ['1'] },
    { name: 'Ready', statusIds: ['2'] },
    { name: 'Done', statusIds: ['3'] }
  ],
  issues: issues.map((i) => ({ key: i.key, summary: `Title ${i.key}`, statusId: i.statusId, statusName: 'x', assignee: i.assignee ?? null }))
})

test('board: the first snapshot brings nothing; then created, moved and assigned, each once', () => {
  const one = boardDiff(undefined, board([{ key: 'ACME-1', statusId: '1' }]))
  assert.deepEqual(one.changes, [])
  const two = boardDiff(one.seen, board([{ key: 'ACME-1', statusId: '2', assignee: 'Kim' }, { key: 'ACME-2', statusId: '1' }]))
  assert.deepEqual(
    two.changes.map((c) => [c.key, c.kind, c.column, c.assignee]),
    [
      ['ACME-1', 'moved', 'Ready', 'Kim'],
      ['ACME-1', 'assigned', 'Ready', 'Kim'],
      ['ACME-2', 'created', 'To do', null]
    ]
  )
  assert.deepEqual(boardDiff(two.seen, board([{ key: 'ACME-1', statusId: '2', assignee: 'Kim' }, { key: 'ACME-2', statusId: '1' }])).changes, [])
  // Ticket events batch without a session and add up per ticket.
  const b = new Batcher(1000, 0)
  b.add(two.changes.filter((c) => c.key === 'ACME-1').map((c) => boardEvent(c, 5)))
  const out = b.take((e) => stillTrue(e, undefined), 6)
  assert.equal(out.length, 1)
  assert.match(batchText(out, () => undefined, null), /Ticket "ACME-1 Title ACME-1": "moved to Ready, then assigned to Kim"/)
})

test('rules: archive a merged idle lead once; nudge a quiet session once per spell, never one at a prompt', () => {
  const marks = new Set<string>()
  const merged = sess({ pr: { number: 1, url: 'u', state: 'merged' } })
  assert.equal(archiveDue(merged, marks), 'archiveMerged:s1')
  assert.equal(archiveDue({ ...merged, status: 'working' }, marks), null, 'not while it works')
  assert.equal(archiveDue({ ...merged, ask: { title: 'Bash', question: 'ok?', detail: null } }, marks), null, 'not while it asks')
  assert.equal(archiveDue({ ...merged, parent: 'lead' }, marks), null, 'a helper is its lead’s business')
  assert.equal(archiveDue({ ...merged, pr: pr('passed') }, marks), null, 'open PR')
  assert.equal(archiveDue(merged, new Set(['archiveMerged:s1'])), null, 'once')
  const quiet = sess({ status: 'working', stuck: { k: 'quiet', text: 'working, nothing new for 15+ min', since: 't1' } })
  assert.equal(nudgeDue(quiet, marks), 'nudgeStuck:s1:t1')
  assert.equal(nudgeDue(quiet, new Set(['nudgeStuck:s1:t1'])), null)
  assert.equal(nudgeDue({ ...quiet, stuck: { ...quiet.stuck!, since: 't2' } }, new Set(['nudgeStuck:s1:t1'])), 'nudgeStuck:s1:t2', 'a new spell')
  assert.equal(nudgeDue({ ...quiet, ask: { title: 'Q', question: '?', detail: null } }, marks), null)
  assert.equal(nudgeDue({ ...quiet, stuck: { k: 'errors', text: 'x', since: 't1' } }, marks), null, 'output, just failing')
})

test('ticketStart: a move into the column with a known folder and no session for the key, once', () => {
  const c = { tracker: 'demo', key: 'ACME-5', summary: 'S', kind: 'moved' as const, column: 'Ready for agent', assignee: null, dir: '/r' }
  assert.equal(ticketStartDue(c, 'ready for agent', [], new Set()), 'ticketStart:ACME-5')
  assert.equal(ticketStartDue(c, '', [], new Set()), null, 'no column picked')
  assert.equal(ticketStartDue({ ...c, dir: null }, 'Ready for agent', [], new Set()), null, 'no folder known: no guess')
  assert.equal(ticketStartDue({ ...c, kind: 'assigned' }, 'Ready for agent', [], new Set()), null)
  assert.equal(ticketStartDue(c, 'Ready for agent', [{ key: 'ACME-5', archived: false }], new Set()), null, 'it has a session')
  assert.equal(ticketStartDue(c, 'Ready for agent', [{ key: 'ACME-5', archived: true }], new Set()), 'ticketStart:ACME-5')
  assert.equal(ticketStartDue(c, 'Ready for agent', [], new Set(['ticketStart:ACME-5'])), null, 'once')
})

test('away brief: only when on, away long enough and something happened meanwhile', () => {
  const now = 100 * 60_000
  const base = { since: now - 30 * 60_000, now, awayMin: 20, on: true }
  assert.equal(awayDue({ ...base, happened: [] }), false, 'nothing happened')
  assert.equal(awayDue({ ...base, happened: [base.since - 1] }), false, 'before they left')
  assert.equal(awayDue({ ...base, happened: [base.since + 1] }), true)
  assert.equal(awayDue({ ...base, since: now - 5 * 60_000, happened: [now - 1] }), false, 'not long enough')
  assert.equal(awayDue({ ...base, awayMin: 0, happened: [now - 1] }), false, 'off')
  assert.equal(awayDue({ ...base, on: false, happened: [now - 1] }), false)
  assert.match(awayText(base.since, now, [], () => undefined), /back after 30 min away/)
})

test('costs: one count per message id, cache writes split 5 min and 1 h, unknown models count tokens only', () => {
  const rec = (id: string, model: string, u: Record<string, unknown>) =>
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-11T10:00:00.000Z', message: { id, model, usage: u } })
  const u = usageOf(rec('m1', 'claude-opus-5-5', { input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 4000, cache_creation: { ephemeral_1h_input_tokens: 1000 } }))!
  assert.equal(u.msg, 'm1')
  // 1000*4 + 2000*20 + 10000*0.2 + 3000*5 + 1000*8 = 69000 per million.
  assert.equal(Math.round(usdOf(u.model, u.usage)! * 1e6), 69_000)
  assert.equal(priceOf('claude-opus-4-1-20250805')?.input, 15, 'longest prefix wins')
  assert.equal(priceOf('claude-opus-4-5-20251101')?.input, 5)
  assert.equal(priceOf('gpt-9'), null)
  assert.equal(usageOf(JSON.stringify({ type: 'user', message: { content: 'usage assistant' } })), null)
  const t = zero()
  addUsage(t, u.model, u.usage)
  addUsage(t, 'mystery-model', u.usage)
  assert.equal(t.tokens, 2 * 17_000)
  assert.equal(t.unpriced, 1)
  assert.equal(dayOf('2026-12-11T10:00:00.000Z').length, 10)
  const today = '2026-12-11'
  const list = [
    { id: 'p1', name: 'acme-api', days: { [today]: { tokens: 1, usd: 6, unpriced: 0 } }, budget: 5 },
    { id: 'p2', name: 'acme-web', days: { [today]: { tokens: 1, usd: 1, unpriced: 0 } }, budget: 5 },
    { id: null, name: 'Other', days: { [today]: { tokens: 1, usd: 99, unpriced: 0 } }, budget: null }
  ]
  assert.deepEqual(budgetsPassed(list, today, new Set()).map((p) => p.id), ['p1'])
  assert.deepEqual(budgetsPassed(list, today, new Set(['p1:2026-12-11'])), [], 'once a day')
})
