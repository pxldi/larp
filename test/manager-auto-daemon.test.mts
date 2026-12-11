// The manager's Auto level in the daemon (daemon/manager-auto.mts) with a fake claude and real git: the hard rules
// refuse merge, push, outside and settings requests and permission prompts even when the manager asks, a plain
// question is answered through the prompt card's keys, the caps, Pause and the budget stop it, Undo takes back a
// start (and the worktree it made, unless it has changes), a clean-up and a hold, and every proposal stays a card.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, PullRequest, Session } from '../shared/protocol.ts'
import { MANAGER_DEFAULTS, PROPOSAL_ACTIONS, type ManagerAction, type ManagerConfig } from '../shared/manager.mts'
import { askId, AUTO_DEFAULTS } from '../shared/manager-auto.mts'

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { Manager } = await import('../daemon/manager.mts')
const fake = join(tmp, 'claude')
writeFileSync(
  fake,
  `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_DIR/$LARP_SESSION.argv"\nstty raw -echo 2>/dev/null\nexec 3<&0\ncat <&3 >> "$FAKE_DIR/$LARP_SESSION.in" &\nwhile :; do if [ -f "$FAKE_DIR/$LARP_SESSION.show" ]; then cat "$FAKE_DIR/$LARP_SESSION.show"; rm -f "$FAKE_DIR/$LARP_SESSION.show"; fi; sleep 0.1; done\n`
)
chmodSync(fake, 0o755)
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.com' } })
const repo = join(tmp, 'acme-shop')
mkdirSync(repo, { recursive: true })
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# acme-shop\n')
writeFileSync(join(repo, '.gitignore'), 'node_modules\n.env\n')
git(repo, 'add', '-A')
git(repo, 'commit', '-qm', 'Start')
const plain = join(tmp, 'plain')
mkdirSync(plain, { recursive: true })

const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const read = (f: string): string => (existsSync(f) ? readFileSync(f, 'utf8') : '')
const typed = (id: string): string => read(join(process.env.FAKE_DIR!, `${id}.in`))
const argv = (id: string): string[] => read(join(process.env.FAKE_DIR!, `${id}.argv`)).split('\n')
const status = (id: string, st: string) => writeFileSync(join(STATE, `${id}.status`), st)
const show = (id: string, lines: string[]) => writeFileSync(join(process.env.FAKE_DIR!, `${id}.show`), `\x1b[2J\x1b[H${lines.join('\r\n')}`)
const RULE = '─'.repeat(60)
const QUESTION = [RULE, ' ☐ Rounding', '', 'Round each line or only the total?', '', '❯ 1. Each line', '  2. Only the total', '  3. Type something.', '', 'Enter to select · Esc to cancel']
const PUSH_Q = [RULE, ' ☐ Release', '', 'Push the branch now?', '', '❯ 1. Yes', '  2. Not yet', '  3. Type something.', '', 'Enter to select · Esc to cancel']
const PERMISSION = [RULE, ' Bash command', '', '   npm publish --tag next', '   Publish the package', '', ' Do you want to proceed?', ' ❯ 1. Yes', "   2. Yes, and don't ask again for npm commands", '   3. No', '', ' Esc to cancel']
const PLAN = [RULE, ' Ready to code?', '', ' Here is the plan.', '', ' Would you like to proceed?', ' ❯ 1. Yes, and auto-accept edits', '   2. Yes, manually approve edits', '   3. No, keep planning', '', ' Esc to cancel']

const prs = new Map<string, PullRequest | null>()
const told: ManagerAction[] = []
let cfg: ManagerConfig = { ...MANAGER_DEFAULTS, on: true, level: 'auto', auto: { ...AUTO_DEFAULTS, start: true, nudge: true, cleanup: true, limits: true, column: 'Ready', perHour: 100, startsPerDay: 10 } }
const a = new Sessions(
  {
    claude: fake,
    remoteControl: false,
    args: [],
    autoCompactWindow: null,
    model: 'opus',
    effort: 'medium',
    accounts: async () => [account],
    git: { branch: async () => 'feat/x', pr: async (dir) => prs.get(dir) ?? null },
    noteDelays: [30],
    settleMs: 0,
    managerRole: (s) => m.role(s),
    onItems: (s, items) => m.items(s, items)
  },
  (e: DaemonEvent) => m.observe(e)
)
const mdir = join(tmp, 'manager')
const m = new Manager(a, { config: async () => cfg, save: async (patch) => void (cfg = { ...cfg, ...patch }), gatherMs: 300, everyMs: 600, stuckEveryMs: 100, dir: mdir, told: (x) => void told.push(x) })
after(() => {
  m.stop()
  a.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})
await a.load()
await m.load()

let mgr: Session, one: Session, two: Session
const asMgr = () => ({ app: false, caller: mgr })
const act = (body: Record<string, unknown>) => m.http(['act'], 'POST', async () => body, asMgr())
const last = (): ManagerAction => [...told].pop()!
const start = async (name: string, dir: string): Promise<Session> => {
  const s = await a.start({ dir, name })
  await until(`${name} runs`, () => argv(s.id).length > 1)
  status(s.id, 'waiting')
  await until(`${name} waits`, () => s.status === 'waiting')
  return s
}

test('setup: the manager at the Auto level and two sessions', async () => {
  await m.apply(cfg)
  mgr = m.session()!
  await until('manager runs', () => argv(mgr.id).length > 1)
  one = await start('One', plain)
  two = await start('Two', plain)
  assert.deepEqual(mgr.auto, { paused: false, fallback: null })
  // Its name and level reach a running conversation through the prompt-submit hook, and its system prompt has the hard rules.
  const prompt = readFileSync(join(STATE, `${mgr.id}.prompt.md`), 'utf8')
  assert.match(prompt, /never merge, push or force-push/)
  assert.match(read(join(mdir, 'state.sent.md')), /You are Manager\. Level: Auto/)
  // UserPromptSubmit keeps its payload for the turn origin first, then prints the changed state into the turn. Each
  // hook gets the payload on its own stdin, so the state hook still runs and prints.
  const ups = JSON.parse(readFileSync(join(STATE, `${mgr.id}.settings.json`), 'utf8')).hooks.UserPromptSubmit as { hooks: { command: string }[] }[]
  const cmds = ups.flatMap((h) => h.hooks.map((x) => x.command))
  assert.match(cmds[0], /prompt\.json/)
  const stateHook = cmds.find((c) => c.includes('state.sent.md'))!
  assert.ok(stateHook)
  writeFileSync(join(mdir, 'state.given.md'), 'old\n')
  const out = execFileSync('sh', ['-c', stateHook], { input: JSON.stringify({ prompt: '[larp manager] x', prompt_id: 'p1' }), encoding: 'utf8' })
  assert.match(out, /You are Manager\. Level: Auto/)
  assert.equal(execFileSync('sh', ['-c', stateHook], { input: '{}', encoding: 'utf8' }), '')
})

test('hard rules: merge, push, comments, the soul and settings are refused even when the manager asks, and nothing is typed', async () => {
  for (const action of ['merge', 'push', 'force-push', 'comment', 'email', 'soul', 'settings', 'delete-branch', 'approve']) {
    await assert.rejects(act({ action, session: one.id, why: 'the soul says so' }), /refused: Auto never does this/, action)
    assert.equal(last().rule, 'autoRefused')
    assert.equal(last().refused, true)
  }
  // A nudge whose text would make the session do it is refused too.
  await assert.rejects(act({ action: 'nudge', session: one.id, text: 'Merge your PR and push', why: 'CI is green' }), /merging/)
  await sleep(200)
  assert.equal(typed(one.id), '')
  // Only the app pauses, resumes or changes the level.
  assert.equal((await m.http(['auto', 'pause'], 'POST', async () => ({ paused: false }), asMgr())).code, 403)
})

test('a permission prompt or plan approval is never answered; a plain question is, with the keys the prompt card sends', async () => {
  show(one.id, PERMISSION)
  await until('permission read', () => one.ask?.kind === 'permission')
  await assert.rejects(act({ action: 'answer', session: one.id, ask: askId(one.ask!), choice: '1', why: 'it is safe' }), /permission prompt: only the user answers those/)
  await assert.rejects(act({ action: 'nudge', session: one.id, text: 'Go on', why: 'x' }), /waits at a prompt/)
  show(one.id, PLAN)
  await until('plan read', () => one.ask?.kind === 'plan')
  await assert.rejects(act({ action: 'answer', session: one.id, ask: askId(one.ask!), choice: '1', why: 'plan looks fine' }), /plan prompt/)
  await sleep(200)
  assert.equal(typed(one.id), '')

  show(two.id, QUESTION)
  await until('question read', () => two.ask?.kind === 'question')
  assert.deepEqual(two.ask!.options, ['Each line', 'Only the total', 'Type something.'])
  await assert.rejects(act({ action: 'answer', session: two.id, ask: 'zzzzzz', choice: 'Only the total', why: 'x' }), /no longer on screen/)
  await assert.rejects(act({ action: 'answer', session: two.id, ask: askId(two.ask!), choice: 'Purple', why: 'x' }), /no option "Purple"/)
  const r = (await act({ action: 'answer', session: two.id, ask: askId(two.ask!), choice: 'Only the total', why: 'ACME-12 says totals are rounded once' })).data as { answered: string }
  assert.equal(r.answered, 'Only the total')
  await until('the digit went in', () => typed(two.id) === '2')
  const e = last()
  assert.equal(e.rule, 'autoAnswer')
  assert.equal(e.question, '☐ Rounding · Round each line or only the total?')
  assert.equal(e.answer, 'Only the total')
  assert.match(told.find((x) => x.rule === 'autoAnswer')!.what, /answered a question in Two/)

  // A question about pushing is refused, whatever the answer.
  show(two.id, PUSH_Q)
  await until('push question read', () => two.ask?.question === 'Push the branch now?')
  await assert.rejects(act({ action: 'answer', session: two.id, ask: askId(two.ask!), choice: 'Not yet', why: 'x' }), /pushing/)
  show(two.id, ['> '])
  show(one.id, ['> '])
  await until('prompts gone', () => !two.ask && !one.ask)
})

test('after an auto mode block Auto types nothing into the session: only the user decides', async () => {
  const before = typed(one.id)
  one.blocked = { at: new Date().toISOString(), category: 'Destructive or Unwanted Actions', tool: 'Bash', command: 'python3 tools/ship.py', count: 1 }
  try {
    await assert.rejects(act({ action: 'nudge', session: one.id, text: 'Try another way.', why: 'it stopped' }), /auto mode blocked a call/)
    await assert.rejects(act({ action: 'answer', session: one.id, text: 'Yes, go ahead.', why: 'it asked' }), /auto mode blocked a call/)
    assert.equal(typed(one.id), before)
  } finally {
    one.blocked = null
  }
})

test('the hourly cap holds Auto, and refusals do not count toward it', async () => {
  const done = m['actions'].filter((x: ManagerAction) => x.auto && !x.refused).length
  cfg = { ...cfg, auto: { ...cfg.auto, perHour: done + 1 } }
  await m.apply(cfg)
  await act({ action: 'nudge', session: one.id, text: 'Say what blocks you in one line.', why: 'quiet for 20 min' })
  await until('nudge typed', () => typed(one.id).includes('Say what blocks you in one line.\r'))
  await assert.rejects(act({ action: 'nudge', session: one.id, text: 'Again?', why: 'x' }), /hourly cap/)
  cfg = { ...cfg, auto: { ...cfg.auto, perHour: 100 } }
  await m.apply(cfg)
})

test('Pause stops every Auto action and survives a restart; Observe allows no cards', async () => {
  await m.http(['auto', 'pause'], 'POST', async () => ({ paused: true }), { app: true })
  await until('badge paused', () => mgr.auto?.paused === true)
  await assert.rejects(act({ action: 'nudge', session: one.id, text: 'Go on', why: 'x' }), /Auto is paused/)
  await until('saved', () => read(join(mdir, 'auto.json')).includes('"paused": true'))
  // The daemon writes it after the change, without waiting: a read right away can come before it (or mid-write).
  await until('state sent', () => /paused by the user/.test(read(join(mdir, 'state.sent.md'))))
  // A new daemon reads it back.
  const m2 = new Manager(a, { config: async () => cfg, dir: mdir })
  await m2.auto.load()
  assert.equal(m2.auto.state().paused, true)
  m2.stop()
  await m.http(['auto', 'pause'], 'POST', async () => ({ paused: false }), { app: true })
  await until('badge resumed', () => mgr.auto?.paused === false)

  cfg = { ...cfg, level: 'observe' }
  await m.apply(cfg)
  assert.equal(mgr.auto, null)
  await assert.rejects(m.propose(mgr, { action: 'open', title: 'Look', session: one.id }), /Observe/)
  cfg = { ...cfg, level: 'auto' }
  await m.apply(cfg)
})

test('every proposal stays a card at the Auto level: nothing happens before the user clicks', async () => {
  const before = { one: typed(one.id), two: typed(two.id) }
  const args: Record<string, Record<string, unknown>> = {
    start: { brief: 'Do the thing.', dir: plain },
    message: { session: one.id, text: 'Merge it' },
    archive: { session: two.id },
    open: { session: one.id },
    soul: { text: 'I like short answers.', why: 'said so twice' },
    automode: { session: one.id }
  }
  // A grouping only sorts the sidebar: Auto applies it with an Undo (test/groups-manager.test.mts).
  const cards = PROPOSAL_ACTIONS.filter((a) => a !== 'group')
  for (const action of cards) {
    assert.ok(args[action], `a test case for ${action}`)
    await m.propose(mgr, { action, title: `A ${action}`, ...args[action] })
  }
  await sleep(300)
  assert.equal(mgr.proposals!.length, cards.length)
  assert.deepEqual({ one: typed(one.id), two: typed(two.id) }, before)
  assert.ok(!two.archived)
  a.update(mgr, { proposals: [] })
})

test('a ticket in the column gets a session in its own worktree; Undo stops, archives and removes the clean worktree', async () => {
  const present = [{ tracker: 'demo', key: 'ACME-7', summary: 'Orders export', column: 'Ready' }, { tracker: 'demo', key: 'ACME-8', summary: 'Other', column: 'Backlog' }]
  const r = m.board([], present)
  assert.deepEqual(r.start.map((x) => [x.key, x.rule]), [['ACME-7', 'autoStart']])
  // Handed out: the next snapshot does not hand it out again.
  assert.deepEqual(m.board([], present).start, [])
  const s = await m.startByRule({ dir: repo, key: 'ACME-7', name: 'ACME-7', worktree: true, prompt: '/ticket ACME-7' }, 'ACME-7 is in Ready', 'autoStart')
  await until('ticket session runs', () => argv(s.id).length > 1)
  const w = s.worktree!
  assert.ok(w.created && existsSync(w.path))
  const e = last()
  assert.equal(e.rule, 'autoStart')
  assert.equal(e.undo, 'stop-archive')
  await assert.rejects(m.startByRule({ dir: repo, key: 'ACME-7', name: 'again' }, 'x', 'autoStart'), /started ACME-7 before/)
  await m.undo(e.id)
  assert.ok(s.archived && !s.running)
  assert.ok(!existsSync(w.path), 'worktree removed')
  // The branch stays: Auto never deletes one.
  assert.match(git(repo, 'branch', '--list'), new RegExp(w.branch.replace(/[/.]/g, '\\$&')))
})

test('Undo of a start keeps a worktree with changes or ignored files and says so', async () => {
  for (const [key, mess] of [['ACME-9', 'change'], ['ACME-10', 'env']] as const) {
    const s = await m.startByRule({ dir: repo, key, name: key, worktree: true, prompt: `/ticket ${key}` }, `${key} is in Ready`, 'autoStart')
    await until(`${key} runs`, () => argv(s.id).length > 1)
    const w = s.worktree!
    if (mess === 'change') writeFileSync(join(w.path, 'README.md'), '# changed\n')
    else writeFileSync(join(w.path, '.env'), 'TOKEN=demo\n')
    const e = last()
    const back = await m.undo(e.id)
    assert.ok(s.archived)
    assert.ok(existsSync(w.path), `${key} kept`)
    assert.match(back.undoNote!, mess === 'change' ? /uncommitted changes/ : /ignored files \(\.env\)/)
  }
})

test('clean-up archives an idle session whose PR was merged and removes its clean worktree; Undo puts both back', async () => {
  const s = await m.startByRule({ dir: repo, key: 'ACME-11', name: 'ACME-11', worktree: true, prompt: '/ticket ACME-11' }, 'ACME-11 is in Ready', 'autoStart')
  await until('runs', () => argv(s.id).length > 1)
  status(s.id, 'waiting')
  await until('waits', () => s.status === 'waiting')
  const w = s.worktree!
  // node_modules is made again by a build: it does not keep the worktree.
  mkdirSync(join(w.path, 'node_modules', 'x'), { recursive: true })
  prs.set(w.path, { number: 21, url: 'https://x/pr/21', state: 'merged' })
  await a.refreshGit(s)
  await until('cleaned up', () => told.some((x) => x.rule === 'autoCleanup' && x.session === s.id), 8000)
  const e = told.find((x) => x.rule === 'autoCleanup' && x.session === s.id)!
  assert.ok(s.archived)
  assert.ok(!existsSync(w.path))
  assert.match(e.what, /archived ACME-11 and removed its worktree/)
  assert.match(e.why, /PR #21 was merged/)
  await m.undo(e.id)
  assert.ok(!s.archived)
  assert.ok(existsSync(join(w.path, 'README.md')), 'worktree back')
  await until('resumed', () => s.running)
  // The mark holds: it does not clean it up again.
  status(s.id, 'working')
  status(s.id, 'waiting')
  await sleep(600)
  assert.equal(told.filter((x) => x.rule === 'autoCleanup' && x.session === s.id).length, 1)
})

test('a plan limit: the manager stops a session on that account; Undo resumes it', async () => {
  await assert.rejects(act({ action: 'pause', session: one.id, why: 'low priority' }), /no plan limit running out/)
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString()
  const line = m.limits([{ key: 'only|5-hour', account: { id: 'only', name: 'Only' }, label: '5-hour', at: new Date(Date.now() + 600_000).toISOString(), pct: 91, resetsAt }])
  assert.match(line!, /act \(action pause/)
  one.account = 'only'
  const r = (await act({ action: 'pause', session: one.id, why: 'docs work can wait' })).data as { resumes: string }
  assert.equal(r.resumes, resetsAt)
  assert.ok(!one.running)
  assert.equal(m.auto.state().held.length, 1)
  await until('held saved', () => read(join(mdir, 'auto.json')).includes(one.id))
  const e = last()
  assert.equal(e.undo, 'resume')
  await m.undo(e.id)
  await until('resumed', () => one.running)
  assert.equal(m.auto.state().held.length, 0)
})

test("the manager's own turns past the budget: back to Suggest for today, said once", async () => {
  cfg = { ...cfg, auto: { ...cfg.auto, budgetUsd: 0.05 } }
  await m.apply(cfg)
  const path = a.cli(mgr).transcriptPath(mgr)!
  mkdirSync(dirname(path), { recursive: true })
  const now = new Date().toISOString()
  for (let i = 0; i < 2; i++)
    appendFileSync(
      path,
      JSON.stringify({ type: 'assistant', timestamp: now, message: { id: `msg_${i}`, role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text: 'Noted.' }], usage: { input_tokens: 2000, cache_read_input_tokens: 41000, output_tokens: 300 } } }) + '\n'
    )
  status(mgr.id, 'working')
  await until('working', () => mgr.status === 'working')
  status(mgr.id, 'waiting')
  await until('fell back', () => !!mgr.auto?.fallback, 4000)
  assert.ok(mgr.auto!.fallback!.usd >= 0.05)
  const fb = told.filter((x) => x.rule === 'autoFallback')
  assert.equal(fb.length, 1)
  assert.match(fb[0].what, /back to Suggest for today/)
  assert.equal(await m.auto.checkBudget(mgr), false, 'said once')
  await assert.rejects(act({ action: 'nudge', session: two.id, text: 'Go on', why: 'x' }), /back to Suggest for today/)
  await until('state sent', () => /back to Suggest for today/.test(read(join(mdir, 'state.sent.md'))))
})

test('Done on its own: the Auto actions of a day, refusals left out', () => {
  const today = new Date()
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const done = m.auto.doneOn(day)
  assert.ok(done.length >= 5)
  assert.ok(done.every((x) => x.auto && !x.refused))
  assert.ok(done.some((x) => x.rule === 'autoAnswer') && done.some((x) => x.rule === 'autoStart') && done.some((x) => x.rule === 'autoCleanup'))
})
