// Accounts: the config list, which account a new session gets, the usage bars from Anthropic's answer, the
// usage poller (fake files and fetch, no network) and sessions that start and resume on their account (a fake
// claude that only records how it was started).
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { type Account, type AccountUse, DEFAULT_ACCOUNTS, mapUsage, parseAccounts, pickAccount, startDefaults } from '../shared/accounts.mts'
import { POLL_MS, USAGE_URL, UsagePoller } from '../src/main/usage.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

const HOME = '/home/someone'
const PERSONAL: Account = { id: 'personal', name: 'Personal', provider: 'claude', configDir: '~/.claude' }
const TEAM: Account = { id: 'team', name: 'Team', provider: 'claude', configDir: '~/.claude-team' }
const ACCOUNTS = [PERSONAL, TEAM]

test('accounts: a missing or empty list is the default account', () => {
  assert.deepEqual(parseAccounts(undefined), DEFAULT_ACCOUNTS)
  assert.deepEqual(parseAccounts([]), DEFAULT_ACCOUNTS)
  assert.equal(DEFAULT_ACCOUNTS[0].name, 'Default')
  assert.equal(DEFAULT_ACCOUNTS[0].configDir, '~/.claude')
})

test('accounts: entries are checked, provider defaults to claude, name to the id', () => {
  assert.deepEqual(parseAccounts([{ id: 'team', configDir: '~/.claude-team' }]), [
    { id: 'team', name: 'team', provider: 'claude', configDir: '~/.claude-team' }
  ])
  assert.throws(() => parseAccounts({}), /must be a list/)
  assert.throws(() => parseAccounts([{ id: 'Bad Id', configDir: '~/.x' }]), /lower-case/)
  assert.throws(() => parseAccounts([PERSONAL, PERSONAL]), /Two accounts/)
  assert.throws(() => parseAccounts([{ id: 'x', configDir: 'relative/dir' }]), /absolute/)
  assert.throws(() => parseAccounts([{ id: 'x', provider: 'other', configDir: '~/.x' }]), /not supported/)
})

const use = (account: string, dir: string, createdAt: string, extra: Partial<AccountUse> = {}): AccountUse => ({ account, dir, createdAt, ...extra })

test('accounts: an account may have its own model and effort; anything else there is refused', () => {
  const [a, b] = parseAccounts([
    { id: 'work', configDir: '~/.claude-work', model: 'sonnet', effort: 'high' },
    { id: 'home', configDir: '~/.claude', model: null }
  ])
  assert.deepEqual([a.model, a.effort], ['sonnet', 'high'])
  assert.equal('model' in b, false)
  assert.throws(() => parseAccounts([{ id: 'x', configDir: '~/.c', model: 'two words' }]), /model/)
  assert.throws(() => parseAccounts([{ id: 'x', configDir: '~/.c', effort: 'huge' }]), /effort/)
})

test('start defaults: the account model and effort, each falling back to the config', () => {
  const cfg = {
    model: 'opus',
    effort: 'medium',
    accounts: parseAccounts([
      { id: 'work', configDir: '~/.claude-work', model: 'sonnet' },
      { id: 'home', configDir: '~/.claude', effort: 'high' }
    ])
  }
  assert.deepEqual(startDefaults(cfg, 'work'), { model: 'sonnet', effort: 'medium' })
  assert.deepEqual(startDefaults(cfg, 'home'), { model: 'opus', effort: 'high' })
  assert.deepEqual(startDefaults(cfg, 'gone'), { model: 'opus', effort: 'medium' })
  assert.deepEqual(startDefaults(cfg, null), { model: 'opus', effort: 'medium' })
})

test('pick account: a named account wins', () => {
  assert.equal(pickAccount(ACCOUNTS, [], { account: 'team', dir: '/r/a' }).id, 'team')
})

test('pick account: helpers run on their lead account', () => {
  const sessions = [use('team', '/r/a', '2026-01-01T00:00:00Z', { id: 'lead' }), use('personal', '/r/b', '2026-01-02T00:00:00Z')]
  assert.equal(pickAccount(ACCOUNTS, sessions, { dir: '/r/b', parent: 'lead' }).id, 'team')
})

test('pick account: the one last used in the same repo, worktrees count for their repo', () => {
  const sessions = [
    use('personal', '/r/a', '2026-01-01T00:00:00Z'),
    use('team', '/r/a-proj1-wt', '2026-01-03T00:00:00Z', { worktree: { repo: '/r/a' } }),
    use('personal', '/r/b', '2026-01-04T00:00:00Z')
  ]
  assert.equal(pickAccount(ACCOUNTS, sessions, { dir: '/r/a' }).id, 'team')
  assert.equal(pickAccount(ACCOUNTS, sessions, { dir: '/r/b' }).id, 'personal')
})

test('pick account: a new repo takes the account last used for the same project key, else the first', () => {
  const sessions = [use('team', '/r/a', '2026-01-01T00:00:00Z', { key: 'PROJ-1' }), use('personal', '/r/b', '2026-01-02T00:00:00Z', { key: 'OTHER-4' })]
  assert.equal(pickAccount(ACCOUNTS, sessions, { dir: '/r/new', key: 'PROJ-77' }).id, 'team')
  assert.equal(pickAccount(ACCOUNTS, sessions, { dir: '/r/new' }).id, 'personal')
})

test('pick account: accounts no longer configured are skipped', () => {
  const sessions = [use('gone', '/r/a', '2026-01-05T00:00:00Z'), use('team', '/r/a', '2026-01-01T00:00:00Z')]
  assert.equal(pickAccount(ACCOUNTS, sessions, { dir: '/r/a' }).id, 'team')
  assert.equal(pickAccount(ACCOUNTS, [], { account: 'gone', dir: '/r/a' }).id, 'personal')
})

// The shape of Anthropic's usage answer (2026-12), values made up.
const ANSWER = {
  five_hour: null,
  seven_day: { utilization: 40, resets_at: '2026-01-10T04:00:00+00:00' },
  limits: [
    { kind: 'weekly_all', group: 'weekly', percent: 40, severity: 'normal', resets_at: '2026-01-10T04:00:00+00:00', scope: null, is_active: true, percent_precise: 39.5 },
    {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: 20,
      severity: 'normal',
      resets_at: '2026-01-10T04:00:01+00:00',
      scope: { model: { id: null, display_name: 'Fable' }, surface: null },
      is_active: false,
      percent_precise: 19.8
    }
  ]
}

test('usage: one bar per limit, labelled by kind and scope, no session window when the plan has none', () => {
  assert.deepEqual(mapUsage(ANSWER), [
    { label: 'Week', pct: 39.5, resetsAt: '2026-01-10T04:00:00+00:00' },
    { label: 'Week · Fable', pct: 19.8, resetsAt: '2026-01-10T04:00:01+00:00' }
  ])
})

test('usage: a session window comes first; limits without a percentage are left out', () => {
  const body = {
    limits: [
      ...ANSWER.limits,
      { kind: 'session', group: 'session', percent: 12, resets_at: '2026-01-05T15:00:00+00:00', scope: null },
      { kind: 'weekly_scoped', group: 'weekly', percent: null, resets_at: null, scope: { model: { display_name: 'Other' } } }
    ]
  }
  assert.deepEqual(
    mapUsage(body).map((w) => w.label),
    ['5h', 'Week', 'Week · Fable']
  )
})

test('usage: unknown kinds keep a readable label; old answers without limits use the windows that exist', () => {
  assert.equal(mapUsage({ limits: [{ kind: 'monthly_all', percent: 5 }] })[0].label, 'Month')
  assert.equal(mapUsage({ limits: [{ kind: 'burst_cap', percent: 5 }] })[0].label, 'Burst cap')
  assert.deepEqual(mapUsage({ five_hour: null, seven_day: { utilization: 30, resets_at: null } }), [{ label: 'Week', pct: 30, resetsAt: null }])
  assert.deepEqual(mapUsage(null), [])
})

// ---- The poller, against fake credential files and a fake fetch.

const NOW = Date.parse('2026-01-05T12:00:00Z')
const TOKEN = 'fake-access-token-123'

function poller(files: Record<string, string>, answer: (url: string, init: RequestInit) => { status: number; body?: unknown }) {
  const calls: { url: string; init: RequestInit }[] = []
  const changes: unknown[] = []
  let now = NOW
  const p = new UsagePoller(
    {
      accounts: async () => ACCOUNTS,
      // Keys with /, whatever separator join() used.
      readText: async (path) => files[path.replaceAll('\\', '/')] ?? null,
      fetch: async (url, init) => {
        calls.push({ url, init })
        const a = answer(url, init)
        return { ok: a.status < 300, status: a.status, json: async () => a.body }
      },
      home: HOME,
      now: () => now
    },
    (u) => changes.push(u)
  )
  return { p, calls, changes, later: (ms: number) => (now += ms) }
}

const creds = (expiresAt: number): string => JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, refreshToken: 'fake-refresh', expiresAt } })

test('poller: each account with its own login; one without a login says so', async () => {
  const { p, calls } = poller({ [`${HOME}/.claude/.credentials.json`]: creds(NOW + 3_600_000) }, () => ({ status: 200, body: ANSWER }))
  const list = await p.poll()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, USAGE_URL)
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`)
  assert.equal(calls[0].init.redirect, 'error')
  assert.deepEqual(
    list.map((u) => [u.account.name, u.windows.map((w) => w.label), u.problem]),
    [
      ['Personal', ['Week', 'Week · Fable'], null],
      ['Team', [], 'Not signed in']
    ]
  )
  assert.match(list[1].hint ?? '', /CLAUDE_CONFIG_DIR=~\/\.claude-team claude \/login/)
  assert.ok(!JSON.stringify(list).includes(TOKEN), 'the token is not in what the app shows or caches')
})

test('poller: an expired token is not sent; the meter says so', async () => {
  const { p, calls } = poller({ [`${HOME}/.claude/.credentials.json`]: creds(NOW - 1) }, () => ({ status: 200, body: ANSWER }))
  const list = await p.poll()
  assert.equal(calls.length, 0)
  assert.equal(list[0].problem, 'Sign-in expired')
})

test('poller: an expired login is renewed by Claude Code and then asked with', async () => {
  let token = creds(NOW - 1)
  const renewed: string[] = []
  const p = new UsagePoller(
    {
      accounts: async () => [{ id: 'default', name: 'Personal', provider: 'claude', configDir: '~/.claude' }],
      readText: async () => token,
      fetch: async () => ({ ok: true, status: 200, json: async () => ANSWER }),
      home: HOME,
      now: () => NOW,
      renew: async (dir) => {
        renewed.push(dir)
        token = creds(NOW + 3_600_000)
      }
    },
    () => {}
  )
  const list = await p.poll()
  assert.deepEqual(renewed, [`${HOME}/.claude`])
  assert.equal(list[0].problem, null)
  assert.ok(list[0].windows.length)
})

test('poller: asks every few minutes only; a 429 keeps the last numbers and backs off', async () => {
  let status = 200
  const { p, calls, later } = poller(
    { [`${HOME}/.claude/.credentials.json`]: creds(NOW + 86_400_000), [`${HOME}/.claude-team/.credentials.json`]: creds(NOW + 86_400_000) },
    () => ({ status, body: ANSWER })
  )
  await p.poll()
  assert.equal(calls.length, 2)
  later(30_000)
  await p.poll()
  await p.poll(true)
  assert.equal(calls.length, 2, 'not again within a minute')
  status = 429
  later(POLL_MS)
  const list = await p.poll()
  assert.equal(calls.length, 4)
  assert.deepEqual(list[0].windows.map((w) => w.label), ['Week', 'Week · Fable'])
  assert.equal(list[0].problem, null)
  later(POLL_MS)
  await p.poll()
  assert.equal(calls.length, 4, 'backs off after a 429')
})

test('poller: a refused login shows as expired, the token stays out of the meter', async () => {
  const { p } = poller({ [`${HOME}/.claude/.credentials.json`]: creds(NOW + 3_600_000) }, () => ({ status: 401, body: { error: TOKEN } }))
  const list = await p.poll()
  assert.equal(list[0].problem, 'Sign-in expired')
  assert.ok(!JSON.stringify(list).includes(TOKEN))
})

// ---- Sessions start and resume on their account (fake claude, own state dir).

const tmp = mkdtempSync(join(tmpdir(), 'larp-accounts-'))
process.env.XDG_STATE_HOME = join(tmp, 'state')
const { Sessions, sessionConfigDir, sessionEnv } = await import('../daemon/sessions.mts')
const log = join(tmp, 'claude.log')
const fake = fakeCli(tmp, { log: { file: log, line: '${CLAUDE_CONFIG_DIR-unset}|$*' } })
const repo = join(tmp, 'repo')
const other = join(tmp, 'other')
for (const d of [repo, other]) mkdirSync(d, { recursive: true })
const team: Account = { id: 'team', name: 'Team', provider: 'claude', configDir: join(tmp, 'claude-team') }
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude: fake.command,
  useCustomClaudeExecutable: true,
  remoteControl: false,
  args: fake.args,
  autoCompactWindow: null,
  model: 'opus',
  effort: 'medium',
  accounts: async () => [PERSONAL, team]
})
const started: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of started) s.stopAll()
  return rmTmp(tmp)
})

async function lines(n: number): Promise<string[]> {
  for (let i = 0; i < 100; i++) {
    const l = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
    if (l.length >= n) return l
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`fake claude ran fewer than ${n} times`)
}

test('config dir: ~/.claude runs without CLAUDE_CONFIG_DIR, other accounts with theirs', () => {
  assert.equal(sessionConfigDir(PERSONAL, HOME), null)
  assert.equal(sessionConfigDir({ ...PERSONAL, configDir: `${HOME}/.claude/` }, HOME), null)
  assert.equal(sessionConfigDir(TEAM, HOME), `${HOME}/.claude-team`)
  const env = sessionEnv({ CLAUDE_CONFIG_DIR: '/inherited', PATH: '/bin' }, {}, { id: 's1', configDir: null })
  assert.equal(env.CLAUDE_CONFIG_DIR, undefined, 'nothing inherited from whatever started the daemon')
  assert.equal(sessionEnv({}, {}, { id: 's1', configDir: '/x/team' }).CLAUDE_CONFIG_DIR, '/x/team')
})

test('sessions: start on the chosen account, the next start in that repo defaults to it, a restart resumes on it', async () => {
  const a = new Sessions(opts(), () => {})
  started.push(a)
  await a.load()
  const s1 = await a.start({ dir: repo, account: 'team', prompt: 'hello' })
  assert.equal(s1.account, 'team')
  assert.equal(s1.configDir, team.configDir)
  const s2 = await a.start({ dir: repo })
  assert.equal(s2.account, 'team', 'last used in this repo')
  const s3 = await a.start({ dir: other })
  assert.equal(s3.account, 'personal')
  assert.equal(s3.configDir, null)
  await assert.rejects(a.start({ dir: repo, account: 'nope' }), /no account "nope"/)
  // By session id: the three fake CLIs start side by side, so their lines come in any order.
  const first = new Map((await lines(3)).map((l) => [l.match(/--session-id (\S+)/)?.[1], l.split('|')[0]]))
  assert.deepEqual([first.get(s1.id), first.get(s2.id), first.get(s3.id)], [team.configDir, team.configDir, 'unset'])

  // The daemon stops and starts again: the sessions resume, each on its own account.
  a.stopAll()
  started.pop()
  const b = new Sessions(opts(), () => {})
  started.push(b)
  await b.load()
  const resumed = (await lines(6)).slice(3)
  const byId = new Map(resumed.map((l) => [l.match(/--resume (\S+)/)?.[1], l.split('|')[0]]))
  assert.equal(byId.get(s1.id), team.configDir)
  assert.equal(byId.get(s2.id), team.configDir)
  assert.equal(byId.get(s3.id), 'unset')
  assert.equal(b.find(s1.id)?.account, 'team')

  // Account ids that are no longer configured: the session belongs to the account with its config dir.
  b.stopAll()
  started.pop()
  // Registry writes of the running instance are not awaited: let them land before editing the file.
  await new Promise((r) => setTimeout(r, 500))
  const registry = join(tmp, 'state', 'larp', 'sessions.json')
  const saved = JSON.parse(readFileSync(registry, 'utf8')) as { id: string; account?: string | null; configDir?: string | null }[]
  for (const x of saved) {
    if (x.id === s1.id) x.account = 'renamed'
    if (x.id === s3.id) x.account = 'default'
    if (x.id === s2.id) {
      delete x.account
      delete x.configDir
    }
  }
  writeFileSync(registry, JSON.stringify(saved))
  const c = new Sessions(opts(), () => {})
  started.push(c)
  await c.load()
  assert.equal(c.find(s1.id)?.account, 'team')
  assert.equal(c.find(s3.id)?.account, 'personal')
  assert.equal(c.find(s2.id)?.account, 'personal', 'a session from before accounts ran on ~/.claude')
  assert.equal(c.find(s2.id)?.configDir, null)
})

test('sessions: a start that names no model gets its account model and effort, else the default', async () => {
  const own: Account = { ...team, model: 'sonnet', effort: 'high' }
  const a = new Sessions({ ...opts(), accounts: async () => [PERSONAL, own] }, () => {})
  started.push(a)
  await a.load()
  const ids = [
    (await a.start({ dir: other, account: 'team' })).id,
    (await a.start({ dir: other, account: 'personal' })).id,
    (await a.start({ dir: other, account: 'team', model: 'haiku', effort: 'low' })).id
  ]
  const argsOf = async (id: string): Promise<string> => {
    for (let i = 0; i < 100; i++) {
      const l = existsSync(log) ? readFileSync(log, 'utf8').split('\n').find((x) => x.includes(id)) : undefined
      if (l) return l
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error(`no start for ${id}`)
  }
  const [mine, plain, asked] = await Promise.all(ids.map(argsOf))
  assert.match(mine, /--effort high --model sonnet /)
  assert.match(plain, /--effort medium --model opus /)
  assert.match(asked, /--effort low --model haiku /)
})
