// A lead's helpers through the night: default gates that see options before the subcommand, a repository's own
// gates.json, the merge rule as a setting, standing approvals with what they record, the mode helpers start in,
// whole reports for the lead, and helper worktrees with and without a ticket.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { HelperFacts, Session } from '../shared/protocol.ts'
import {
  agyModeArgs,
  askNote,
  crewText,
  DEFAULT_GATES,
  gateFor,
  logGate,
  markRan,
  mergeGates,
  type HelperConfig,
  parseGates,
  parseHelperConfig,
  parseRepoRules
} from '../shared/helpers.mts'
import { helperNote, NOTE_MAX } from '../shared/subsessions.mts'
import { projectDirName } from '../daemon/transcript.mts'
import { roleArgs } from '../daemon/claude-cli.mts'
import { toolsFor } from '../daemon/mcp.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

const gate = (cmd: string, shared = false) => gateFor(cmd, DEFAULT_GATES, shared)?.name ?? null

test('gates: every default pattern, with options before the subcommand, and what must not trip them', () => {
  const trips: [string, string][] = [
    // push-main
    ['git push origin main', 'push-main'],
    ['git -C /home/u/repo push origin HEAD:main', 'push-main'],
    ['git -C "/a b/repo" push origin HEAD:main', 'push-main'],
    ["git -C '/a b/repo' push origin HEAD:main", 'push-main'],
    ['git -c user.name=x push origin main', 'push-main'],
    ['git --git-dir=/x/.git push origin main', 'push-main'],
    ['git --no-pager -C x push -u origin master', 'push-main'],
    ['git push origin HEAD:refs/heads/main', 'push-main'],
    ['git push origin feat/x:main', 'push-main'],
    ['git push --force origin main', 'push-main'],
    ['git push -f origin +master', 'push-main'],
    ['git push --force-with-lease origin main', 'push-main'],
    ["git push origin 'HEAD:main'", 'push-main'],
    ['cd repo && git push origin main', 'push-main'],
    ['git push origin feat/x\ngit push origin main', 'push-main'],
    // merge (shared: asked with another helper in the repo)
    ['gh pr merge 12 --squash', 'merge'],
    ['gh pr merge -R owner/repo 12', 'merge'],
    ['gh -R owner/repo pr merge 3', 'merge'],
    ['gh pr -R owner/repo merge 3', 'merge'],
    ['gh --repo=owner/repo pr merge 3 --auto', 'merge'],
    ['gh --repo owner/repo pr merge 3', 'merge'],
    ['gh api -X PUT repos/owner/repo/pulls/5/merge', 'merge'],
    // docker-push
    ['docker push registry/app:1', 'docker-push'],
    ['docker --context prod push app', 'docker-push'],
    ['docker image push app', 'docker-push'],
    ['podman push app', 'docker-push'],
    ['docker buildx build --push -t app .', 'docker-push'],
    // the rest
    ['kubectl --context prod apply -f x.yaml', 'kubectl'],
    ['kubectl delete pod x', 'kubectl'],
    ['helm upgrade app ./chart', 'helm'],
    ['flux reconcile kustomization apps', 'flux'],
    ['gh release create v1', 'release'],
    ['gh -R owner/repo release create v1', 'release']
  ]
  for (const [cmd, name] of trips) assert.equal(gate(cmd, true), name, cmd)

  const passes = [
    'git push origin feat/x',
    'git push -u origin feat/login',
    'git push origin fix/main',
    'git push origin main-menu',
    'git push origin feat/main',
    'git push origin main:feat/x',
    'git push --force-with-lease=main:abc origin feat/x',
    'git commit -m "push main"',
    'git pull origin main',
    'git checkout main',
    'git merge origin/main',
    'git log --grep push main',
    'git push origin feat/x && git checkout main',
    'legit push origin main',
    'gh pr view 12',
    'gh pr checks 12 && echo merge',
    'gh pr create --base main',
    'docker pull app',
    'docker run --rm app push',
    'docker build -t app .',
    'kubectl get pods',
    'helm template app ./chart',
    'gh release view v1'
  ]
  for (const cmd of passes) assert.equal(gate(cmd, true), null, cmd)
})

test('gates: the merge rule is a setting; repository and brief gates only add', () => {
  const merge = 'gh pr merge 3'
  assert.equal(gateFor(merge, DEFAULT_GATES, false, 'when-shared'), null, 'alone in the repo')
  assert.equal(gateFor(merge, DEFAULT_GATES, true, 'when-shared')?.name, 'merge')
  assert.equal(gateFor(merge, DEFAULT_GATES, true, 'off'), null, 'off: helpers work in their own worktrees')
  assert.equal(gateFor(merge, DEFAULT_GATES, false, 'always')?.name, 'merge')
  assert.equal(gateFor('git push origin main', DEFAULT_GATES, false, 'off')?.name, 'push-main', 'the rule touches shared gates only')

  const repo = parseRepoRules(
    {
      gates: [{ name: 'ship', pattern: '\\bship\\.py\\b' }, { name: 'push-main', pattern: 'never' }, { name: 'bad', pattern: '(' }],
      approve: { merge: 'ci-green', 'push-main': 'always', release: 'sometimes' },
      sharedGates: 'off'
    },
    '~/repo/.larp/gates.json'
  )!
  assert.deepEqual(repo.approve, { merge: 'ci-green', 'push-main': 'always' }, 'unknown rules are dropped')
  assert.equal(repo.sharedGates, 'off')
  assert.deepEqual(parseRepoRules([{ name: 'ship', pattern: 'ship' }], 'f')?.gates.map((g) => g.name), ['ship'], 'a bare list is gates')
  assert.equal(parseRepoRules({ nothing: true }, 'f'), null)
  const all = mergeGates(DEFAULT_GATES, repo.gates, parseGates([{ name: 'merge', pattern: 'x' }, { name: 'db', pattern: 'psql' }]))
  assert.deepEqual(
    all.map((g) => g.name),
    [...DEFAULT_GATES.map((g) => g.name), 'ship', 'db']
  )
  assert.equal(all.find((g) => g.name === 'push-main')!.pattern, DEFAULT_GATES[1].pattern, 'a default cannot be replaced by name')
  assert.equal(gateFor('python3 ship.py --prod', all, false)?.name, 'ship')
  assert.equal(gateFor('python3 tools/ship.py', all, false)?.name, 'ship')
  assert.equal(gateFor('python3 shipit.py', all, false), null)
})

test('settings: config.json parts, agy flags, launch flags', () => {
  assert.deepEqual(parseHelperConfig({}), { helperMode: 'auto', sharedGates: 'when-shared', approve: {} })
  assert.deepEqual(
    parseHelperConfig({ helperMode: 'default', delegation: 'subagents-only', maxHelpers: 2, sharedGates: 'off', approve: { merge: 'ci-green' } }),
    { helperMode: 'manual', sharedGates: 'off', approve: { merge: 'ci-green' } },
    'the old orchestrator keys are ignored'
  )
  assert.equal(parseHelperConfig({ helperMode: 'yolo' }).helperMode, 'auto')
  assert.deepEqual(agyModeArgs('auto'), ['--mode', 'auto'])
  assert.deepEqual(agyModeArgs('acceptEdits'), ['--mode', 'accept-edits'])
  assert.deepEqual(agyModeArgs('bypassPermissions'), ['--dangerously-skip-permissions'])
  assert.deepEqual(agyModeArgs('manual'), [])
  assert.deepEqual(roleArgs({ prompt: null, addDirs: ['/crew'], hooks: {}, window: null, mode: 'auto' }), ['--permission-mode', 'auto'])
  const names = toolsFor('plain').map((t) => t.name)
  assert.ok(names.includes('start_helper') && names.includes('read_report'))
  assert.ok('rule' in toolsFor('plain').find((t) => t.name === 'open_gate')!.inputSchema.properties)
})

test('notes and roster: a long report is cut and names read_report; standing approvals are named and logged', () => {
  const h = { id: 'h1', name: 'API', key: null }
  const short = helperNote(h, 'PR #3 open, CI green.')
  assert.ok(short.endsWith('> PR #3 open, CI green.'))
  assert.ok(!short.includes('read_report'))
  const long = 'x'.repeat(NOTE_MAX + 500)
  const cut = helperNote(h, long)
  assert.match(cut, new RegExp(`first ${NOTE_MAX} of ${NOTE_MAX + 500} characters\\. read_report with session "h1" gives the whole report\\.$`))

  const ask = askNote(h, 'May I merge #3?', 'merge', { rule: 'ci-green', source: 'config.json' })
  assert.match(ask, /a standing approval covers it \(merge: ci-green, from config\.json\), so pass rule: true/)
  assert.doesNotMatch(askNote(h, 'May I merge?', 'merge'), /standing/)

  let log = logGate(undefined, { gate: 'merge', by: 'rule', rule: 'ci-green (config.json)', words: 'merge: ci-green (config.json); PR #3: 4 checks passed', at: '2026-01-01T03:12:00Z' })
  log = markRan(log, 'merge', 'gh pr merge 3   --squash', '2026-01-01T03:13:00Z')!
  assert.deepEqual(log[0].ran, { at: '2026-01-01T03:13:00Z', command: 'gh pr merge 3 --squash' })
  for (let i = 0; i < 30; i++) log = logGate(log, { gate: 'x', by: 'lead', words: 'go', at: `t${i}` })
  assert.equal(log.length, 20, 'the log keeps the newest 20')
  const lead = { id: 'l', name: 'Lead', key: null, dir: '/r', prompt: null, createdAt: '', status: 'waiting', statusAt: null, running: true, remote: null } as Session
  const helper = { ...lead, id: 'h', name: 'API', parent: 'l', gateLog: [{ gate: 'merge', by: 'rule', rule: 'ci-green (config.json)', words: '', at: '', ran: { at: '', command: 'gh pr merge 3' } }] } as Session
  assert.match(crewText(lead, [helper]), /gates used: merge \(standing approval ci-green \(config\.json\)\)/)
})

// ---- The daemon ----------------------------------------------------------------------------------------------

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const fake = fakeCli(tmp, { argsLine: '$FAKE_DIR/$LARP_SESSION.args', input: '$FAKE_DIR/$LARP_SESSION.in' })
const repo = join(tmp, 'repo')
mkdirSync(join(repo, '.larp'), { recursive: true })
const configDir = join(tmp, 'claude-config')
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir }
let orch: Partial<HelperConfig> = {}
let facts: HelperFacts['checks'] = null
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude: fake.command,
  remoteControl: false,
  args: fake.args,
  autoCompactWindow: 250_000,
  model: 'opus',
  effort: 'medium',
  accounts: async () => [account],
  git: {
    branch: async () => 'feat/x',
    pr: async () => ({ number: 3, url: 'https://example.test/pr/3', state: 'open' }),
    facts: async (): Promise<HelperFacts> => ({ branch: 'feat/x', lastCommit: null, ahead: 1, behind: 0, uncommitted: 0, pr: { number: 3, url: 'u', state: 'open' }, checks: facts, mergeable: null })
  },
  noteDelays: [30, 150, 400],
  settleMs: 0,
  attentionMs: 50,
  helpers: async () => ({ ...parseHelperConfig({}), ...orch })
})
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  return rmTmp(tmp)
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const read = (f: string): string => (existsSync(f) ? readFileSync(f, 'utf8') : '')
const typed = (id: string): string => read(join(process.env.FAKE_DIR!, `${id}.in`))
const launches = (id: string): string[] => read(join(process.env.FAKE_DIR!, `${id}.args`)).split('\n').filter(Boolean)
const status = (id: string, st: string) => writeFileSync(join(STATE, `${id}.status`), st)
async function daemon(): Promise<InstanceType<typeof Sessions>> {
  const a = new Sessions(opts(), () => {})
  running.push(a)
  await a.load()
  return a
}

test('daemon: helpers start and resume in the configured permission mode; leads get theirs from the setting', async () => {
  orch = {}
  const a = await daemon()
  const lead = await a.start({ dir: repo, prompt: 'Ship' })
  await until('lead launched', () => launches(lead.id).length === 1)
  assert.ok(!launches(lead.id)[0].includes('--permission-mode'), 'the lead keeps the account default')

  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'Build it' })
  await until('helper launched', () => launches(h.id).length === 1)
  assert.match(launches(h.id)[0], /--permission-mode auto/)
  orch = { helperMode: 'acceptEdits' }
  a.kill(h)
  await until('helper stopped', () => !h.running)
  await a.resume(h)
  await until('helper resumed', () => launches(h.id).length === 2)
  assert.ok(launches(h.id)[1].startsWith(`--resume ${h.id}`))
  assert.match(launches(h.id)[1], /--permission-mode acceptEdits/, 'a resume reads the setting again')
  orch = {}
})

test('daemon: a helper started with its own tools and compact window keeps them on resume; a lead ignores them', async () => {
  orch = {}
  const a = await daemon()
  const lead = await a.start({ dir: repo, prompt: 'Ship', tools: ['Bash'], window: 90_000 })
  assert.equal(lead.tools, undefined)
  assert.equal(lead.window, undefined)
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'Build it', tools: ['Bash', 'Read', 'bad name', 3 as unknown as string], window: 90_000 })
  assert.deepEqual(h.tools, ['Bash', 'Read', 'ToolSearch'])
  assert.equal(h.window, 90_000)
  await until('helper launched', () => launches(h.id).length === 1)
  assert.match(launches(h.id)[0], /--tools Bash,Read,ToolSearch(\s|$)/)
  a.kill(h)
  await until('helper stopped', () => !h.running)
  await a.resume(h)
  await until('helper resumed', () => launches(h.id).length === 2)
  assert.match(launches(h.id)[1], /--tools Bash,Read,ToolSearch(\s|$)/)
  const small = await a.start({ dir: repo, parent: lead.id, prompt: 'Check it', window: 10_000 })
  assert.equal(small.window, undefined, 'a window under 50k is dropped')
  await until('small launched', () => launches(small.id).length === 1)
  assert.ok(!launches(small.id)[0].includes('--tools'), 'without tools a helper keeps them all')
})

test('daemon: gates.json adds gates and approvals, read once when the lead starts; standing approvals open gates and are logged', async () => {
  writeFileSync(
    join(repo, '.larp', 'gates.json'),
    JSON.stringify({ gates: [{ name: 'ship', pattern: '\\bship\\.py\\b' }], approve: { ship: 'always' } })
  )
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  assert.equal(lead.repoRules?.gates[0].name, 'ship')
  // A helper that rewrites the file later does not change its lead's rules.
  writeFileSync(join(repo, '.larp', 'gates.json'), JSON.stringify({ approve: { 'push-main': 'always' } }))
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'api' })
  const twin = await a.start({ dir: repo, parent: lead.id, prompt: 'tests' })
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')

  // The blocked command from the report: git with -C before push.
  const blocked = await a.gate(h, `git -C ${repo} push origin HEAD:main`)
  assert.equal(blocked.blocked, true)
  assert.match(blocked.message!, /gated \(push-main\)/)
  await assert.rejects(a.openGateByRule(h, 'push-main'), /no standing approval covers the gate "push-main"/)

  // The repository's own gate, opened by its standing approval.
  assert.equal((await a.gate(h, 'python3 ship.py')).blocked, true)
  const ask = a.ask(h, 'May I ship?', 'ship')
  await until('ask note names the approval', () => typed(lead.id).includes('a standing approval covers it (ship: always, from'))
  a.pollAsk(h, ask)
  const r = await a.openGateByRule(h, 'ship')
  assert.equal(r.rule, 'always')
  assert.match(a.pollAsk(h, ask).answer!, /open for one run under the standing approval always/)
  assert.equal((await a.gate(h, 'python3 ship.py --prod')).blocked, false)
  assert.equal((await a.gate(h, 'python3 ship.py')).blocked, true, 'one run')
  const entry = h.gateLog!.at(-1)!
  assert.equal(entry.by, 'rule')
  assert.match(entry.rule!, /^always \(.*gates\.json\)$/)
  assert.equal(entry.ran?.command, 'python3 ship.py --prod')

  // config.json's merge approval: only on green CI, which LARP checks itself.
  orch = { approve: { merge: 'ci-green' } }
  assert.equal((await a.gate(h, 'gh pr merge 3 --squash')).blocked, true, 'the twin works in the same repo')
  facts = null
  await assert.rejects(a.openGateByRule(h, 'merge'), /PR #3 has no CI checks/)
  facts = { passed: 3, failed: 0, pending: 2, failing: [] }
  await assert.rejects(a.openGateByRule(h, 'merge'), /2 checks of PR #3 are still running/)
  facts = { passed: 3, failed: 1, pending: 0, failing: ['lint'] }
  await assert.rejects(a.openGateByRule(h, 'merge'), /1 failing: lint/)
  facts = { passed: 4, failed: 0, pending: 0, failing: [] }
  const opened = await a.openGateByRule(h, 'merge')
  assert.equal(opened.checked, 'PR #3: 4 checks passed')
  assert.equal(h.gates!.find((g) => g.name === 'merge')!.open?.by, 'rule')
  assert.equal((await a.gate(h, 'gh pr merge 3 --squash')).blocked, false)
  assert.match(a.crew(lead), /gates used: .*merge \(standing approval ci-green \(config\.json\)\)/)

  // The merge rule as a setting, and per brief.
  orch = { sharedGates: 'off' }
  assert.equal((await a.gate(h, 'gh pr merge 3')).blocked, false, 'off in config.json')
  const strict = await a.start({ dir: repo, parent: lead.id, prompt: 'docs', sharedGates: 'always' })
  assert.equal((await a.gate(strict, 'gh pr merge 4')).blocked, true, 'the brief says always')
  orch = {}
  a.verify(twin, 'done')
  facts = null
})

test('daemon: the lead gets a long report whole through report(); the note says how much it cut', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'write it up' })
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')
  const report = `Done: PR #7.\n${'Finding. '.repeat(500)}\nOpen: nothing.`
  const file = join(configDir, 'projects', projectDirName(h.dir), `${h.id}.jsonl`)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(
    file,
    `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: report }] } })}\n`
  )
  status(h.id, 'waiting')
  await until('report note typed into the lead', () => typed(lead.id).includes('read_report with session'))
  assert.ok(typed(lead.id).includes(`first ${NOTE_MAX} of ${report.length} characters`))
  const whole = await a.report(h)
  assert.equal(whole.text, report)
  assert.equal(whole.chars, report.length)
})

test('daemon: a helper in a ticket worktree and one in the main checkout share the repository for the merge rule', async () => {
  const { execFileSync } = await import('node:child_process')
  const g = join(tmp, 'gitrepo')
  mkdirSync(g, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', g, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(g, 'README.md'), 'x\n')
  git('add', 'README.md')
  git('commit', '-qm', 'init')
  const a = await daemon()
  const lead = await a.start({ dir: g })
  const wt = await a.start({ dir: g, parent: lead.id, prompt: 'api', key: 'PROJ-1', worktree: true })
  assert.ok(wt.worktree?.path && wt.dir !== g, 'the helper got its own worktree')
  assert.equal((await a.gate(wt, 'gh pr merge 1')).blocked, false, 'alone in the repository')
  const main = await a.start({ dir: g, parent: lead.id, prompt: 'docs' })
  assert.equal((await a.gate(wt, 'gh pr merge 1')).blocked, true, 'the other helper works in the main checkout of the same repository')
  assert.equal((await a.gate(main, 'gh pr merge 1')).blocked, true)
  // A helper without a ticket gets a worktree of its own when its lead asks for one, named after it.
  const own = await a.start({ dir: g, parent: lead.id, prompt: 'Tidy the docs', name: 'Docs tidy', worktree: true })
  assert.ok(own.worktree?.path && own.dir !== g && own.key === null, JSON.stringify(own.worktree))
  assert.match(own.worktree!.branch, new RegExp(`h-${own.id.slice(0, 8)}`))
  assert.match(own.worktree!.branch, /docs-tidy/)
})

test('daemon: one open gate does not let a second gated step chained to it through', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'api', sharedGates: 'always' })
  a.openGate(h, 'merge', 'Go, merge it', 'lead')
  const chained = await a.gate(h, 'gh pr merge 12 --squash && git push origin HEAD:main')
  assert.equal(chained.blocked, true)
  assert.match(chained.message!, /gated \(push-main\)/)
  assert.ok(h.gates!.find((g) => g.name === 'merge')!.open, 'the merge gate stays open for the merge alone')
  a.openGate(h, 'push-main', 'Go, push it too', 'lead')
  assert.equal((await a.gate(h, 'gh pr merge 12 --squash && git push origin HEAD:main')).blocked, false, 'both open: it runs')
  assert.equal(h.gates!.filter((g) => g.open).length, 0, 'both used up')
  assert.equal(h.gateLog!.filter((e) => e.ran).length, 2)
})
