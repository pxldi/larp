// The manager in the daemon (daemon/manager.mts) with a fake claude: off by default and silent, on it starts with
// its own model and tools, other sessions' changes reach it in one message per batch and only at its free turn,
// stuck marks come from the rules, and its proposals do what the user clicks.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { MANAGER_DEFAULTS, MANAGER_PREFIX, type ManagerConfig } from '../shared/manager.mts'
import { wantsTitle } from '../shared/auto-title.mts'
import { transcriptPath } from '../daemon/transcript.mts'

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { Manager } = await import('../daemon/manager.mts')
const fake = join(tmp, 'claude')
// Logs its arguments and everything typed into it (see held.test.mts for the fd 3 trick).
writeFileSync(
  fake,
  `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_DIR/$LARP_SESSION.argv"\nstty raw -echo 2>/dev/null\nexec 3<&0\ncat <&3 >> "$FAKE_DIR/$LARP_SESSION.in" &\nwhile :; do sleep 1; done\n`
)
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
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
/** How many batches and briefs the manager got: each starts with the prefix. */
const messages = (id: string): string[] => typed(id).split(MANAGER_PREFIX).slice(1)

let cfg: ManagerConfig = { ...MANAGER_DEFAULTS }
let skew = 0
const a = new Sessions(
  {
    claude: fake,
    remoteControl: false,
    args: [],
    autoCompactWindow: null,
    model: 'opus',
    effort: 'medium',
    accounts: async () => [account],
    git: { branch: async () => null, pr: async () => null },
    noteDelays: [30],
    settleMs: 0,
    managerRole: (s) => m.role(s),
    onItems: (s, items) => m.items(s, items)
  },
  (e: DaemonEvent) => m.observe(e)
)
const m = new Manager(a, { config: async () => cfg, save: async (patch) => void (cfg = { ...cfg, ...patch }), clock: () => Date.now() + skew, gatherMs: 300, everyMs: 1500, stuckEveryMs: 100, dir: join(tmp, 'manager') })
after(() => {
  m.stop()
  a.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})
await a.load()
await m.load()

const start = async (name: string): Promise<Session> => {
  const s = await a.start({ dir: repo, name })
  await until(`${name} runs`, () => argv(s.id).length > 1)
  return s
}
const summary = async () => (await m.http([], 'GET', async () => ({}), { app: true })).data as { pending: number; dueAt: number | null; session: string | null }

let s1: Session, s2: Session, s3: Session, mgr: Session

test('off by default: no manager session, no events kept, nothing typed anywhere', async () => {
  s1 = await start('Fix login')
  s2 = await start('Docs')
  s3 = await start('Refactor')
  for (const s of [s1, s2, s3]) status(s.id, 'working')
  await until('working', () => [s1, s2, s3].every((s) => s.status === 'working'))
  status(s1.id, 'waiting')
  await until('s1 done', () => s1.status === 'waiting')
  await sleep(400)
  assert.equal(m.session(), undefined)
  assert.deepEqual(await summary(), { ...(await summary()), session: null, pending: 0, dueAt: null })
  assert.equal(m.sent.length, 0)
})

test('on: one manager on opus at medium, no built-in tools, its LARP tools allowed, in its own folder', async () => {
  cfg = { ...cfg, on: true }
  await m.apply(cfg)
  mgr = m.session()!
  assert.ok(mgr?.manager)
  await until('manager runs', () => argv(mgr.id).length > 1)
  const args = argv(mgr.id)
  const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1]
  assert.equal(after('--model'), 'opus')
  assert.equal(after('--effort'), 'medium')
  assert.equal(args.filter((x) => x === '--model').length, 1)
  assert.equal(after('--tools'), '')
  assert.equal(after('--allowedTools'), 'mcp__larp')
  assert.ok(args.includes('--strict-mcp-config'), 'none of the user\'s own MCP servers')
  assert.equal(mgr.dir, join(tmp, 'manager'))
  // Its name is the user's, never a small model's title.
  assert.equal(mgr.nameFrom, 'user')
  assert.equal(wantsTitle(mgr, 'A long first message with plenty of words in it'), false)
  assert.ok(read(join(STATE, `${mgr.id}.prompt.md`)).includes('notes.md'))
  // A second "on" makes no second manager.
  await m.apply({ ...cfg })
  assert.equal(a.list().filter((s) => s.manager).length, 1)
})

test('changes of three sessions go in as one message once the manager is free; none while idle', async () => {
  status(mgr.id, 'waiting')
  await until('manager waits', () => mgr.status === 'waiting')
  // Turn finished, a prompt waiting, another turn finished: within the gather time.
  status(s1.id, 'working')
  await until('s1 works', () => s1.status === 'working')
  status(s1.id, 'waiting')
  s2.ask = { title: 'Bash command', question: 'Do you want to proceed?', detail: 'npm publish' }
  s2.status = 'attention'
  a.update(s2, {})
  status(s3.id, 'waiting')
  await until('one message', () => messages(mgr.id).length === 1, 4000)
  const msg = messages(mgr.id)[0]
  assert.match(msg, /3 changes/)
  assert.match(msg, /"Fix login".*finished its turn/)
  assert.match(msg, /"Docs".*waits for the user: "Bash command · Do you want to proceed\?"/)
  assert.match(msg, /"Refactor".*finished its turn/)
  // Idle: nothing pending, no timer, nothing typed.
  await sleep(2000)
  assert.equal(messages(mgr.id).length, 1)
  assert.equal((await summary()).dueAt, null)
})

test('the next batch waits for the interval, and for the manager to end its turn', async () => {
  const before = messages(mgr.id).length
  status(mgr.id, 'working')
  await until('manager works', () => mgr.status === 'working')
  status(s3.id, 'working')
  await until('s3 works', () => s3.status === 'working')
  status(s3.id, 'waiting')
  await sleep(2000)
  assert.equal(messages(mgr.id).length, before, 'not while the manager works')
  status(mgr.id, 'waiting')
  await until('sent at its free turn', () => messages(mgr.id).length === before + 1, 3000)
  assert.match(messages(mgr.id).at(-1)!, /1 change/)
})

test('a prompt answered before the batch goes out is not sent', async () => {
  const before = messages(mgr.id).length
  await sleep(1600)
  s3.ask = { title: 'Edit file', question: 'Make this edit?', detail: null }
  s3.status = 'attention'
  a.update(s3, {})
  s3.ask = null
  s3.status = 'working'
  a.update(s3, {})
  await sleep(1000)
  assert.equal(messages(mgr.id).length, before)
})

test('Brief asks for a report at the free turn', async () => {
  const before = messages(mgr.id).length
  await m.brief()
  await until('brief typed', () => messages(mgr.id).length === before + 1)
  assert.match(messages(mgr.id).at(-1)!, /asks for a brief/)
})

test('stuck: quiet while working, then the mark goes when it works on; the manager hears of it', async () => {
  status(s1.id, 'working')
  await until('s1 works', () => s1.status === 'working')
  cfg = { ...cfg, stuckMin: 1 }
  await m.apply(cfg)
  skew = 61_000
  await until('s1 marked', () => s1.stuck?.k === 'quiet')
  await until('manager told', () => messages(mgr.id).some((x) => /"Fix login".*looks stuck/.test(x)), 4000)
  skew = 0
  // A new line in its transcript, as Claude Code writes it, reaches the rules through the daemon's own follower
  // (no app attached): the mark goes.
  const path = transcriptPath(s1.dir, s1.id, s1.configDir)
  mkdirSync(dirname(path), { recursive: true })
  const rec = { type: 'assistant', uuid: 'a-1', isSidechain: false, timestamp: new Date().toISOString(), message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Still on it.' }] } }
  appendFileSync(path, JSON.stringify(rec) + '\n')
  await until('mark gone', () => !s1.stuck, 8000)
})

test('proposals: start needs a folder, message is typed in (not into a prompt), archive puts away', async () => {
  await assert.rejects(m.propose(mgr, { action: 'start', title: 'New work', brief: 'Do X' }), /dir/)
  const start = await m.propose(mgr, { action: 'start', title: 'New work', brief: 'Do X', dir: repo })
  assert.equal(start.dir, repo)
  await assert.rejects(m.propose(mgr, { action: 'message', title: 'Nudge', session: s2.id }), /text/)
  const msg = await m.propose(mgr, { action: 'message', title: 'Nudge', session: s2.id, text: 'Please rebase on main' })
  // s2 still waits at its prompt: a message would answer it.
  await assert.rejects(m.run(a.find(mgr.id)!, msg.id), /prompt/)
  s2.ask = null
  s2.status = 'waiting'
  a.update(s2, {})
  await m.run(mgr, msg.id)
  await until('typed into s2', () => typed(s2.id).includes('Please rebase on main'))
  await assert.rejects(m.propose(mgr, { action: 'archive', title: 'Done', session: s3.id }), /still working/)
  status(s3.id, 'waiting')
  await until('s3 waits', () => s3.status === 'waiting')
  const arch = await m.propose(mgr, { action: 'archive', title: 'Done', session: s3.id })
  await m.run(mgr, arch.id)
  assert.equal(s3.archived, true)
  assert.deepEqual(mgr.proposals?.map((p) => p.id), [start.id])
  await assert.rejects(m.propose(mgr, { action: 'open', title: 'Me', session: mgr.id }), /manager/)
})

test('name and icon: the settings name its session and tell it its name; a rename of the session sets the setting', async () => {
  assert.equal(mgr.name, 'Manager')
  assert.equal(mgr.managerIcon, 'compass')
  status(mgr.id, 'waiting')
  await until('manager waits', () => mgr.status === 'waiting')
  const before = argv(mgr.id).join(' ')
  cfg = { ...cfg, name: 'Watchtower', icon: 'radar' }
  await m.apply(cfg)
  assert.equal(mgr.name, 'Watchtower')
  assert.equal(mgr.managerIcon, 'radar')
  // Claude Code keeps the system prompt on --resume, so the name goes to the running conversation through its
  // prompt-submit hook, once, with no restart.
  const state = join(tmp, 'manager', 'state.sent.md')
  assert.match(read(state), /^\[larp manager\] You are Watchtower\./)
  await sleep(300)
  assert.equal(argv(mgr.id).join(' '), before)
  // A conversation that has a transcript is not new: its hook gives the line.
  const tp = transcriptPath(mgr.dir, mgr.id, mgr.configDir)!
  mkdirSync(dirname(tp), { recursive: true })
  if (!existsSync(tp)) writeFileSync(tp, '')
  const hook = (await m.role(mgr)).hooks!.promptSubmit!
  assert.match(execFileSync('sh', ['-c', hook], { encoding: 'utf8' }), /You are Watchtower\./)
  assert.doesNotMatch(execFileSync('sh', ['-c', hook], { encoding: 'utf8' }), /You are Watchtower/)
  // A new conversation has the name in its prompt.
  assert.match(read(join(STATE, `${mgr.id}.prompt.md`)), /You are Watchtower, the manager/)
  // Renamed from its row (or rename_session): the setting follows, and so does the hook's line.
  a.rename(mgr, 'Lighthouse', undefined)
  await until('saved', () => cfg.name === 'Lighthouse')
  assert.equal(m.config().name, 'Lighthouse')
  await until('hook has the new name', () => /You are Lighthouse\./.test(read(state)))
  assert.match(execFileSync('sh', ['-c', hook], { encoding: 'utf8' }), /You are Lighthouse\./)
})

test('off again: the manager stops and is put away; events are no longer kept', async () => {
  cfg = { ...cfg, on: false }
  await m.apply(cfg)
  await until('stopped', () => !mgr.running)
  assert.equal(mgr.archived, true)
  status(s1.id, 'waiting')
  await until('s1 done', () => s1.status === 'waiting')
  assert.equal((await summary()).pending, 0)
})

test('on again: the same manager resumes, with its model and effort on the resume too', async () => {
  cfg = { ...cfg, on: true, model: 'sonnet', effort: 'high' }
  await m.apply(cfg)
  await until('running again', () => mgr.running && !mgr.archived)
  await until('resumed', () => argv(mgr.id).includes('--resume') && argv(mgr.id).includes('sonnet'))
  const args = argv(mgr.id)
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet')
  assert.equal(args[args.indexOf('--effort') + 1], 'high')
  assert.equal(a.list().filter((s) => s.manager).length, 1)
})

test('archived from its tab like any session: the setting goes off with it', async () => {
  assert.equal(cfg.on, true)
  a.rename(mgr, undefined, undefined, true)
  await until('off', () => cfg.on === false && m.config().on === false)
  await until('stopped', () => !mgr.running)
})
