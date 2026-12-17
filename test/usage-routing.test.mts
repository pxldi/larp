import './isolate.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, AccountUsage } from '../shared/accounts.mts'
import { appliesTo, bestAccount } from '../shared/usage-routing.mts'
import { UsageBoard } from '../daemon/usage.mts'

const T0 = Date.parse('2026-12-11T10:00:00Z')
const MIN = 60_000
const iso = (ms: number): string => new Date(ms).toISOString()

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

test('the usage board drops invalid meters and routes from the current readings', () => {
  const board = new UsageBoard(() => T0)
  const current = [meter(TEAM, [['5h', 20]]), meter(PERSONAL, [['5h', 70]])]
  board.set([...current, { junk: true }])
  assert.deepEqual(board.get(), current)
  assert.equal(board.best(cfg, { prefer: 'personal' })?.id, 'team')
})
