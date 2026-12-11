// Plan-limit forecasts from the usage readings, the account with the most headroom for a helper, and the one
// warning the manager gets when a limit runs out within 30 minutes.
import './isolate.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, AccountUsage } from '../shared/accounts.mts'
import {
  addSample,
  appliesTo,
  bestAccount,
  forecast,
  forecastText,
  MIN_SAMPLES,
  planAlertLine,
  planAlerts,
  runsOut,
  runsOutText,
  type UsageSample,
  withForecasts
} from '../shared/usage-forecast.mts'
import { UsageBoard } from '../daemon/usage.mts'
import { UsagePoller } from '../src/main/usage.mts'

const T0 = Date.parse('2026-12-11T10:00:00Z')
const MIN = 60_000
const H = 60 * MIN
const iso = (ms: number): string => new Date(ms).toISOString()

/** Readings every 5 minutes from `from` to `to` (ms after T0) at `perHour` percent an hour, starting at `start`. */
function readings(start: number, perHour: number, from: number, to: number, resetsAt: string | null, whole = false): UsageSample[] {
  let out: UsageSample[] = []
  for (let t = from; t <= to; t += 5 * MIN) {
    const p = start + (perHour * (t - from)) / H
    out = addSample(out, { at: T0 + t, pct: whole ? Math.floor(p) : p, resetsAt })
  }
  return out
}

test('forecast: a fast burn runs out before the 5h reset, at the time the pace gives', () => {
  const reset = iso(T0 + 4 * H)
  // 40% → 60% over the last hour: 20%/h, 40% left → 2 h after the last reading.
  const s = readings(40, 20, 0, 60 * MIN, reset)
  const f = forecast(s, { label: '5h', pct: 60, resetsAt: reset }, T0 + 60 * MIN)
  assert.equal(f.k, 'out')
  assert.equal(f.k === 'out' && f.at, iso(T0 + 3 * H))
})

test('forecast: a slow burn resets before it is hit', () => {
  const reset = iso(T0 + 2 * H)
  const s = readings(30, 5, 0, 60 * MIN, reset)
  assert.deepEqual(forecast(s, { label: '5h', pct: 35, resetsAt: reset }, T0 + 60 * MIN), { k: 'safe' })
})

test('forecast: no change over a long enough span is safe; a used-up limit is full', () => {
  const reset = iso(T0 + 4 * H)
  const flat = readings(50, 0, 0, 30 * MIN, reset)
  assert.deepEqual(forecast(flat, { label: '5h', pct: 50, resetsAt: reset }, T0 + 30 * MIN), { k: 'safe' })
  assert.deepEqual(forecast(flat, { label: '5h', pct: 100, resetsAt: reset }, T0 + 30 * MIN), { k: 'full' })
})

test('forecast: too few readings, too short a span, or old readings say not enough data', () => {
  const reset = iso(T0 + 4 * H)
  const two = readings(10, 30, 0, 5 * MIN, reset)
  assert.equal(two.length, 2)
  assert.ok(two.length < MIN_SAMPLES)
  assert.deepEqual(forecast(two, { label: '5h', pct: 12.5, resetsAt: reset }, T0 + 5 * MIN), { k: 'sparse' })
  // Three readings within 10 minutes: below the 15-minute span a 5h limit needs.
  const short = readings(10, 30, 0, 10 * MIN, reset)
  assert.deepEqual(forecast(short, { label: '5h', pct: 15, resetsAt: reset }, T0 + 10 * MIN), { k: 'sparse' })
  // Enough readings, but the last is 30 minutes old (the app was offline).
  const old = readings(10, 30, 0, 30 * MIN, reset)
  assert.deepEqual(forecast(old, { label: '5h', pct: 25, resetsAt: reset }, T0 + 60 * MIN), { k: 'sparse' })
  assert.deepEqual(forecast([], { label: '5h', pct: 25, resetsAt: reset }, T0), { k: 'sparse' })
})

test('forecast: a week limit needs two hours of readings and reads a whole day back', () => {
  const reset = iso(T0 + 3 * 24 * H)
  const hour = readings(40, 2, 0, H, reset)
  assert.deepEqual(forecast(hour, { label: 'Week', pct: 42, resetsAt: reset }, T0 + H), { k: 'sparse' })
  // 1%/h over the last day after a fast morning long ago: the day's pace counts, not the morning's.
  const fast = readings(0, 10, -30 * H, -27 * H, reset)
  let s = fast
  for (const r of readings(30, 1, -24 * H, 0, reset)) s = addSample(s, r)
  const f = forecast(s, { label: 'Week', pct: 54, resetsAt: reset }, T0)
  // 46% left at 1%/h is 46 h, inside the 72 h to the reset.
  assert.equal(f.k, 'out')
  assert.equal(f.k === 'out' && f.at, iso(T0 + 46 * H))
})

test('forecast: whole-percent readings still give the pace over the span', () => {
  const reset = iso(T0 + 4 * H)
  const s = readings(20, 30, 0, 60 * MIN, reset, true)
  const f = forecast(s, { label: '5h', pct: 50, resetsAt: reset }, T0 + 60 * MIN)
  assert.equal(f.k, 'out')
  // 20 → 50 in an hour: 30%/h, 50% left → 100 minutes.
  assert.equal(f.k === 'out' && f.at, iso(T0 + 60 * MIN + 100 * MIN))
})

test('readings: a repeat is ignored, a reset or a drop starts again', () => {
  const r1 = iso(T0 + H)
  let s = addSample([], { at: T0, pct: 80, resetsAt: r1 })
  s = addSample(s, { at: T0, pct: 81, resetsAt: r1 })
  assert.equal(s.length, 1)
  s = addSample(s, { at: T0 + 5 * MIN, pct: 85, resetsAt: r1 })
  assert.equal(s.length, 2)
  // The reset moved five hours on: a new period.
  s = addSample(s, { at: T0 + 2 * H, pct: 3, resetsAt: iso(T0 + 6 * H) })
  assert.deepEqual(s, [{ at: T0 + 2 * H, pct: 3, resetsAt: iso(T0 + 6 * H) }])
  // A reset time a few seconds off is the same period; a fall in the percentage is not.
  s = addSample(s, { at: T0 + 2 * H + 5 * MIN, pct: 4, resetsAt: iso(T0 + 6 * H + 2_000) })
  assert.equal(s.length, 2)
  s = addSample(s, { at: T0 + 2 * H + 10 * MIN, pct: 1, resetsAt: iso(T0 + 6 * H) })
  assert.equal(s.length, 1)
})

test('words: the popover line, the row mark and the limit that runs out first', () => {
  const now = Date.parse('2026-12-11T15:00:00')
  assert.equal(forecastText({ k: 'sparse' }, now), 'Not enough data for a forecast yet')
  assert.equal(forecastText({ k: 'safe' }, now), 'At this pace it resets before you hit it')
  assert.equal(forecastText({ k: 'out', at: new Date('2026-12-11T16:40:00').toISOString() }, now), 'At this pace it runs out at 16:40')
  assert.match(forecastText({ k: 'out', at: new Date('2026-12-13T09:10:00').toISOString() }, now)!, /runs out at Sun 09:10$/)
  assert.equal(forecastText({ k: 'full' }, now), null)
  assert.equal(forecastText(undefined, now), null)
  const u = {
    windows: [
      { label: '5h', pct: 60, resetsAt: null, forecast: { k: 'out' as const, at: new Date('2026-12-11T16:40:00').toISOString() } },
      { label: 'Week', pct: 70, resetsAt: null, forecast: { k: 'out' as const, at: new Date('2026-12-12T16:40:00').toISOString() } },
      { label: 'Week · Fable', pct: 10, resetsAt: null, forecast: { k: 'safe' as const } }
    ]
  }
  assert.equal(runsOutText(runsOut(u)!, now), '5h limit at 16:40')
  assert.equal(runsOut({ windows: [u.windows[2]] }), null)
})

// ---- Picking an account

const PERSONAL: Account = { id: 'personal', name: 'Personal', provider: 'claude', configDir: '~/.claude' }
const TEAM: Account = { id: 'team', name: 'Team', provider: 'claude', configDir: '~/.claude-team' }
const SPARE: Account = { id: 'spare', name: 'Spare', provider: 'claude', configDir: '~/.claude-spare', model: 'fable' }
const cfg = { model: 'opus', effort: 'medium', accounts: [PERSONAL, TEAM, SPARE] }

const meter = (a: Account, windows: [string, number][], extra: Partial<AccountUsage> = {}): AccountUsage => ({
  account: { id: a.id, name: a.name, provider: 'claude' },
  windows: windows.map(([label, pct]) => ({ label, pct, resetsAt: null })),
  problem: null,
  updatedAt: iso(T0 - 2 * MIN),
  ...extra
})

test('pick: the account with the most headroom against its nearest limit', () => {
  const usage = [meter(PERSONAL, [['5h', 71], ['Week', 40]]), meter(TEAM, [['5h', 22], ['Week', 35]]), meter(SPARE, [['Week', 50]])]
  const b = bestAccount(cfg, usage, { prefer: 'personal', now: T0 })
  assert.equal(b?.id, 'team')
  assert.equal(b?.why, 'most headroom (Week 35% used; Spare Week 50%, Personal 5h 71%)')
})

test('pick: a model-scoped limit counts only for that model; a used-up account is out', () => {
  assert.equal(appliesTo({ label: 'Week · Fable' }, 'fable'), true)
  assert.equal(appliesTo({ label: 'Week · Fable' }, 'opus'), false)
  assert.equal(appliesTo({ label: 'Week' }, 'opus'), true)
  const usage = [meter(PERSONAL, [['Week', 30], ['Week · Fable', 95]]), meter(TEAM, [['Week', 60]]), meter(SPARE, [['Week', 100]])]
  assert.equal(bestAccount(cfg, usage, { now: T0 })?.id, 'personal')
  assert.equal(bestAccount(cfg, usage, { model: 'fable', now: T0 })?.id, 'team')
  // Spare starts with fable by default; its Week is used up, so it is never picked.
  assert.notEqual(bestAccount(cfg, usage, { model: 'fable', now: T0 })?.id, 'spare')
})

test('pick: a tie goes to the lead account; stale, signed-out or missing numbers do not count', () => {
  const usage = [meter(PERSONAL, [['Week', 40]]), meter(TEAM, [['Week', 40.3]])]
  assert.equal(bestAccount(cfg, usage, { prefer: 'team', now: T0 })?.id, 'team')
  assert.equal(bestAccount(cfg, usage, { prefer: 'personal', now: T0 })?.id, 'personal')
  const stale = [meter(PERSONAL, [['Week', 90]]), meter(TEAM, [['Week', 10]], { updatedAt: iso(T0 - 40 * MIN) })]
  const b = bestAccount(cfg, stale, { now: T0 })
  assert.equal(b?.id, 'personal')
  assert.match(b!.why, /2 without fresh numbers\)$/)
  const out = [meter(PERSONAL, [['Week', 90]], { problem: 'Sign-in expired' }), meter(TEAM, [], { updatedAt: null })]
  assert.equal(bestAccount(cfg, out, { now: T0 }), null)
  // One account: nothing to pick.
  assert.equal(bestAccount({ ...cfg, accounts: [PERSONAL] }, [meter(PERSONAL, [['Week', 1]])], { now: T0 }), null)
})

// ---- The manager's warning

test('alerts: a limit that runs out within 30 minutes, or is used up, once per account, limit and period', () => {
  const soon = meter(TEAM, [['5h', 92]])
  soon.windows[0] = { ...soon.windows[0], resetsAt: iso(T0 + 2 * H), forecast: { k: 'out', at: iso(T0 + 20 * MIN) } }
  const later = meter(PERSONAL, [['5h', 50]])
  later.windows[0] = { ...later.windows[0], resetsAt: iso(T0 + 4 * H), forecast: { k: 'out', at: iso(T0 + 90 * MIN) } }
  const told = new Map<string, string | null>()
  const a = planAlerts([soon, later], T0, told)
  assert.deepEqual(
    a.map((x) => [x.account.id, x.label]),
    [['team', '5h']]
  )
  told.set(a[0].key, a[0].resetsAt)
  assert.deepEqual(planAlerts([soon, later], T0 + 5 * MIN, told), [])
  // The endpoint reports the same reset two seconds off: still the same period.
  const drift = { ...soon, windows: [{ ...soon.windows[0], resetsAt: iso(T0 + 2 * H + 2_000) }] }
  assert.deepEqual(planAlerts([drift], T0 + 10 * MIN, told), [])
  // The next period is news again.
  const next = { ...soon, windows: [{ ...soon.windows[0], resetsAt: iso(T0 + 7 * H) }] }
  assert.equal(planAlerts([next], T0 + 5 * H, told).length, 1)
  const full = meter(PERSONAL, [['Week', 100]])
  full.windows[0] = { ...full.windows[0], forecast: { k: 'full' } }
  assert.equal(planAlerts([full], T0, told).length, 1)
  // agy's meter is no account a session names: the manager would read that nothing runs on it.
  const agy: AccountUsage = { ...soon, account: { id: 'agy', name: 'Antigravity', provider: 'agy' } }
  assert.deepEqual(planAlerts([agy], T0, new Map()), [])
  const line = planAlertLine(a[0], T0, ['"ACME-12 Checkout" (s1)'])
  assert.match(line, /^- Account "Team": its 5h limit runs out at \d\d:\d\d at this pace \(92% used, resets \d\d:\d\d\)\. Sessions on it: "ACME-12 Checkout" \(s1\)\.$/)
})

test('usage board: the manager hears once, only while it is on, with the sessions on that account', () => {
  let now = T0
  let on = false
  const told: string[] = []
  const sessions = [
    { id: 's1', key: 'ACME-12', name: 'Checkout', running: true, account: 'team' },
    { id: 's2', key: null, name: 'Docs', running: true, account: 'personal' },
    { id: 's3', key: null, name: 'Old', running: false, account: 'team' }
  ] as unknown as import('../shared/protocol.ts').Session[]
  const board = new UsageBoard({ clock: () => now, sessions: () => sessions, manager: { on: () => on, tell: (t) => told.push(t) } })
  const soon = meter(TEAM, [['5h', 92]])
  soon.windows[0] = { ...soon.windows[0], resetsAt: iso(T0 + 2 * H), forecast: { k: 'out', at: iso(T0 + 20 * MIN) } }
  board.set([soon, { junk: true }])
  assert.equal(board.get().length, 1)
  assert.equal(told.length, 0, 'off: nothing')
  on = true
  board.set([soon])
  now += 5 * MIN
  board.set([{ ...soon, windows: [{ ...soon.windows[0], resetsAt: iso(T0 + 2 * H + 2_000) }] }])
  assert.equal(told.length, 1)
  assert.match(told[0], /^\[larp manager\] A plan limit runs out soon\./)
  assert.match(told[0], /Account "Team": its 5h limit/)
  assert.match(told[0], /"ACME-12 Checkout" \(s1\)/)
  assert.doesNotMatch(told[0], /Docs|Old/)
  // It picks from what it holds.
  const best = board.best(cfg, { prefer: 'team' })
  assert.equal(best?.id, 'team')
})

// ---- Main's poller: readings become forecasts, and survive a restart through the cache

test('poller: each answer is a reading; after enough of them the limit carries a forecast', async () => {
  let now = T0
  let pct = 40
  const reset = iso(T0 + 3 * H)
  const deps = {
    accounts: async () => [TEAM],
    readText: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'test-not-a-token', expiresAt: T0 + 100 * H } }),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ limits: [{ kind: 'session', group: 'session', percent_precise: pct, resets_at: reset }] }) }),
    home: '/home/someone',
    now: () => now
  }
  const p = new UsagePoller(deps, () => {})
  await p.poll()
  assert.deepEqual(p.list()[0].windows[0].forecast, { k: 'sparse' })
  for (let i = 0; i < 12; i++) {
    now += 5 * MIN
    pct += 2
    await p.poll()
  }
  // 2% per 5 min is 24%/h; 64% at the last reading, 36% left → 90 minutes, before the reset.
  const w = p.list()[0].windows[0]
  assert.equal(w.forecast?.k, 'out')
  assert.equal(w.forecast?.k === 'out' && w.forecast.at, iso(now + 90 * MIN))
  // A new poller seeded from the cache has the same pace at once.
  const q = new UsagePoller({ ...deps }, () => {})
  q.seed(p.list())
  q.seedSamples(JSON.parse(JSON.stringify(p.samples())))
  assert.deepEqual(q.list()[0].windows[0].forecast, w.forecast)
  assert.equal(JSON.stringify(p.samples()).includes('test-not-a-token'), false)
})

test('poller: a forecast that turns stale is sent again, without a new answer', async () => {
  let now = T0
  let pct = 40
  let up = true
  const reset = iso(T0 + 3 * H)
  const seen: AccountUsage[][] = []
  const p = new UsagePoller(
    {
      accounts: async () => [TEAM],
      readText: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'test-not-a-token', expiresAt: T0 + 100 * H } }),
      fetch: async () =>
        up
          ? { ok: true, status: 200, json: async () => ({ limits: [{ kind: 'session', group: 'session', percent_precise: pct, resets_at: reset }] }) }
          : { ok: false, status: 503, json: async () => ({}) },
      home: '/home/someone',
      now: () => now
    },
    (u) => seen.push(u)
  )
  for (let i = 0; i <= 12; i++, now += 5 * MIN, pct += 2) await p.poll()
  assert.equal(seen.at(-1)![0].windows[0].forecast?.k, 'out')
  // The endpoint stops answering: the last numbers stay, the forecast goes once they are 20 minutes old.
  up = false
  for (let i = 0; i < 5; i++, now += 5 * MIN) await p.poll()
  assert.equal(seen.at(-1)![0].windows[0].pct, 64, 'the last numbers stay')
  assert.deepEqual(seen.at(-1)![0].windows[0].forecast, { k: 'sparse' })
})

test('withForecasts: an account without limits is left as it is', () => {
  const u = meter(TEAM, [])
  assert.equal(withForecasts(u, () => undefined, T0), u)
})
