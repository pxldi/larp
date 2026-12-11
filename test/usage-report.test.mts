// The `usage` tool's report from made-up readings: fresh, stale, missing, a sign-in problem, a reset that passed,
// agy there or not, spend per account, and that no id, login hint or folder gets out.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountUsage } from '../shared/accounts.mts'
import { inText, reportText, usageReport, type ReportInput } from '../shared/usage-report.mts'

const now = Date.parse('2026-12-11T10:00:00Z')
const iso = (min: number): string => new Date(now + min * 60_000).toISOString()
const H = 60
const D = 24 * H

const accounts = [
  { id: 'acct-personal', name: 'Personal' },
  { id: 'acct-work', name: 'Work' },
  { id: 'acct-spare', name: 'Spare' },
  { id: 'acct-team', name: 'Team' }
]
const list: AccountUsage[] = [
  {
    account: { id: 'acct-personal', name: 'Personal', provider: 'claude' },
    windows: [
      { label: '5h', pct: 40.4, resetsAt: iso(2 * H), forecast: { k: 'safe' } },
      { label: 'Week', pct: 92, resetsAt: iso(3 * D), forecast: { k: 'out', at: iso(4 * H) } },
      { label: 'Week · Fable', pct: 61, resetsAt: iso(3 * D), forecast: { k: 'sparse' } }
    ],
    problem: null,
    updatedAt: iso(-3)
  },
  {
    account: { id: 'acct-work', name: 'Work', provider: 'claude' },
    windows: [
      { label: 'Week', pct: 79, resetsAt: iso(3 * D), forecast: { k: 'safe' } },
      // The 5h window reset after this reading was taken.
      { label: '5h', pct: 100, resetsAt: iso(-10), forecast: { k: 'full' } }
    ],
    problem: null,
    updatedAt: iso(-12)
  },
  {
    // Two hours old: its "out" forecast was made back then and must not be repeated.
    account: { id: 'acct-spare', name: 'Spare', provider: 'claude' },
    windows: [{ label: 'Week', pct: 50, resetsAt: iso(2 * D), forecast: { k: 'out', at: iso(30) } }],
    problem: 'Sign-in expired',
    hint: 'Anthropic refused the login. Run: CLAUDE_CONFIG_DIR=/home/demo/.claude-spare claude',
    updatedAt: iso(-2 * H)
  },
  {
    account: { id: 'agy', name: 'Antigravity', provider: 'agy' },
    windows: [{ label: '5h · Gemini', pct: 31, resetsAt: iso(5 * H), forecast: { k: 'safe' } }],
    problem: null,
    updatedAt: iso(-1)
  }
]
const base: ReportInput = {
  accounts,
  list,
  agyInstalled: true,
  best: { id: 'acct-work', why: 'most headroom (Week 79% used; Personal Week 92%)' },
  costs: { 'acct-personal': { tokens: 1_200_000, usd: 12.404, unpriced: 0 }, 'acct-work': { tokens: 300_000, usd: 3.1, unpriced: 0 } },
  now
}

test('fresh readings: each limit with percent, reset, forecast; spend today; the best account', () => {
  const r = usageReport(base)
  assert.equal(r.now, '2026-12-11T10:00:00.000Z')
  assert.deepEqual(r.best, { account: 'Work', why: 'most headroom (Week 79% used; Personal Week 92%)' })
  assert.deepEqual(
    r.accounts.map((a) => [a.name, a.kind]),
    [
      ['Personal', 'claude'],
      ['Work', 'claude'],
      ['Spare', 'claude'],
      ['Team', 'claude'],
      ['Antigravity', 'antigravity']
    ]
  )
  const p = r.accounts[0]
  assert.equal(p.best, undefined)
  assert.deepEqual(p.reading, { at: iso(-3), age: '3 min ago' })
  assert.deepEqual(p.today, { usd: 12.4, tokens: 1_200_000 })
  assert.deepEqual(
    p.limits.map((l) => [l.limit, l.used, l.forecast]),
    [
      ['5h', 40, 'resets before it runs out'],
      ['Week', 92, 'runs out before reset'],
      ['Week · Fable', 61, 'not enough readings yet']
    ]
  )
  const week = p.limits[1]
  assert.equal(week.resets, iso(3 * D))
  assert.match(week.resetsText!, /^\w{3} \d\d:\d\d, in 3 d$/)
  assert.equal(week.runsOut, iso(4 * H))
  assert.match(week.runsOutText!, /^(\w{3} )?\d\d:\d\d, in 4 h$/)
  assert.match(p.limits[0].resetsText!, /^(\w{3} )?\d\d:\d\d, in 2 h$/)
  assert.equal(r.accounts[1].best, true)
  assert.deepEqual(r.accounts[1].today, { usd: 3.1, tokens: 300_000 })
})

test('a reset that passed since the reading says so; a used-up limit says used up', () => {
  const w = usageReport(base).accounts[1]
  assert.equal(w.reading!.stale, undefined, '12 minutes is still fresh')
  const five = w.limits.find((l) => l.limit === '5h')!
  assert.equal(five.forecast, 'reset since this reading')
  assert.equal(five.resetsText, undefined)
  const used = usageReport({ ...base, list: [{ ...list[1], windows: [{ label: '5h', pct: 100, resetsAt: iso(30), forecast: { k: 'full' } }] }] })
  assert.equal(used.accounts[1].limits[0].forecast, 'used up')
})

test('a stale reading is marked and gets no forecast; its problem shows, its hint does not', () => {
  const s = usageReport(base).accounts[2]
  assert.deepEqual(s.reading, { at: iso(-2 * H), age: '2 h ago', stale: true })
  assert.equal(s.problem, 'Sign-in expired')
  assert.equal(s.limits[0].forecast, 'unknown: no fresh reading')
  assert.equal(s.limits[0].runsOut, undefined)
  assert.deepEqual(s.today, { usd: 0, tokens: 0 })
})

test('an account without a reading is listed as missing', () => {
  const t = usageReport(base).accounts[3]
  assert.deepEqual(t, { name: 'Team', kind: 'claude', reading: null, problem: 'no numbers from the LARP app yet', limits: [], today: { usd: 0, tokens: 0 } })
  // The app's placeholder before its first fetch.
  const placeholder = usageReport({ ...base, list: [{ account: { id: 'acct-team', name: 'Team', provider: 'claude' }, windows: [], problem: null, updatedAt: null }] })
  assert.equal(placeholder.accounts[3].problem, 'no reading yet')
})

test('agy: its meter when the app sent one; missing when installed without one; absent when not installed', () => {
  const a = usageReport(base).accounts[4]
  assert.equal(a.name, 'Antigravity')
  assert.equal(a.today, undefined, 'no spend for agy')
  assert.deepEqual(a.limits.map((l) => [l.limit, l.used]), [['5h · Gemini', 31]])
  const noMeter = usageReport({ ...base, list: list.slice(0, 3) })
  assert.deepEqual(noMeter.accounts[4], { name: 'Antigravity', kind: 'antigravity', reading: null, problem: 'no numbers from the LARP app yet', limits: [] })
  const gone = usageReport({ ...base, list: list.slice(0, 3), agyInstalled: false })
  assert.ok(!gone.accounts.some((x) => x.kind === 'antigravity'))
})

test('no spend known: no today field', () => {
  assert.ok(usageReport({ ...base, costs: null }).accounts.every((a) => !('today' in a)))
})

test('best: why there is none', () => {
  assert.deepEqual(usageReport({ ...base, best: null }).best.account, null)
  assert.match(usageReport({ ...base, best: null }).best.why, /no account with fresh numbers/)
  assert.match(usageReport({ ...base, accounts: accounts.slice(0, 1), best: null }).best.why, /only one Claude Code account/)
})

test('one account by name, any case; agy by its name or "agy"; an unknown name lists the names', () => {
  assert.deepEqual(usageReport({ ...base, only: 'work' }).accounts.map((a) => a.name), ['Work'])
  assert.deepEqual(usageReport({ ...base, only: 'agy' }).accounts.map((a) => a.name), ['Antigravity'])
  // The best pick still looks at every account.
  assert.equal(usageReport({ ...base, only: 'Personal' }).best.account, 'Work')
  assert.throws(() => usageReport({ ...base, only: 'acct-work' }), /no account named acct-work; LARP knows Personal, Work, Spare, Team, Antigravity/)
})

test('the text: a line per account, the best, then one line of JSON without ids, hints or folders', () => {
  const r = usageReport(base)
  const text = reportText(r, now)
  const lines = text.split('\n')
  assert.match(lines[0], /^Personal: 5h 40%, resets (\w{3} )?\d\d:\d\d; Week 92%, runs out (\w{3} )?\d\d:\d\d at this pace, resets \w{3} \d\d:\d\d; Week · Fable 61%, resets \w{3} \d\d:\d\d; ~\$12\.40 today$/)
  assert.match(lines[1], /^Work \(best for new work\): Week 79%, resets \w{3} \d\d:\d\d; 5h 100%, reset since; ~\$3\.10 today$/)
  assert.match(lines[2], /^Spare \(stale reading, 2 h ago\): Sign-in expired; Week 50%, resets \w{3} \d\d:\d\d; ~\$0\.00 today$/)
  assert.equal(lines[3], 'Team: no numbers from the LARP app yet; ~$0.00 today')
  assert.match(lines[4], /^Antigravity: 5h · Gemini 31%, resets (\w{3} )?\d\d:\d\d$/)
  assert.equal(lines[5], 'Best for new work: Work, most headroom (Week 79% used; Personal Week 92%)')
  assert.equal(lines[6], '')
  assert.deepEqual(JSON.parse(lines[7]), r)
  assert.equal(lines.length, 8)
  for (const leak of ['acct-', '.claude', '/home/', 'CLAUDE_CONFIG_DIR', 'hint']) assert.ok(!text.includes(leak), leak)
})

test('relative times', () => {
  assert.equal(inText(iso(12), now), 'in 12 min')
  assert.equal(inText(iso(200), now), 'in 3 h 20 min')
  assert.equal(inText(iso(120), now), 'in 2 h')
  assert.equal(inText(iso(2 * D + 4 * H), now), 'in 2 d 4 h')
  assert.equal(inText(iso(-5), now), 'now')
})
