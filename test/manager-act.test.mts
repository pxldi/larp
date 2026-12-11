// The manager's step 2 in the daemon (daemon/manager.mts) with a fake claude and a fake gh: CI and board events reach
// it in one batch, rules stay off until turned on and then act once each, every action is logged and can be taken
// back, the away brief comes only when something happened, and costs add up per project and day.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, PullRequest, Session } from '../shared/protocol.ts'
import { ciGap, MANAGER_DEFAULTS, MANAGER_PREFIX, NUDGE_TEXT, type ManagerAction, type ManagerConfig } from '../shared/manager.mts'
import { dayOf } from '../shared/costs.mts'
import { transcriptPath } from '../daemon/transcript.mts'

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
const dirs = { api: join(tmp, 'acme-api'), web: join(tmp, 'acme-web'), docs: join(tmp, 'docs') }
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true })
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
const messages = (id: string): string[] => typed(id).split(MANAGER_PREFIX).slice(1)

/** The fake gh: the PR each folder's branch has, and how often it was asked. */
const prs = new Map<string, PullRequest | null>()
let ghCalls = 0
const told: ManagerAction[] = []
let cfg: ManagerConfig = { ...MANAGER_DEFAULTS, on: true }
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
    git: {
      branch: async () => 'feat/x',
      pr: async (dir) => {
        ghCalls++
        return prs.get(dir) ?? null
      }
    },
    noteDelays: [30],
    settleMs: 0,
    managerRole: (s) => m.role(s),
    onItems: (s, items) => m.items(s, items)
  },
  (e: DaemonEvent) => m.observe(e)
)
const projects = [
  { id: 'p-api', name: 'acme-api', color: 'blue' as const, folders: [dirs.api], order: 0 },
  { id: 'p-web', name: 'acme-web', color: 'green' as const, folders: [dirs.web], order: 1 }
]
const m = new Manager(a, {
  config: async () => cfg,
  save: async (patch) => void (cfg = { ...cfg, ...patch }),
  clock: () => Date.now() + skew,
  gatherMs: 300,
  everyMs: 600,
  stuckEveryMs: 100,
  ciFirstMs: 50,
  // A hundredth of the real waits: 600 ms after a change, doubling while nothing changes.
  ciGap: (prev, changed, pending) => ciGap(prev == null ? null : prev * 100, changed, pending) / 100,
  budgetEveryMs: 50,
  dir: join(tmp, 'manager'),
  projects: () => projects,
  told: (x) => void told.push(x)
})
after(() => {
  m.stop()
  a.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})
await a.load()
await m.load()

const start = async (name: string, dir: string, key?: string): Promise<Session> => {
  const s = await a.start({ dir, name, ...(key ? { key } : {}) })
  await until(`${name} runs`, () => argv(s.id).length > 1)
  return s
}
const pr = (state: PullRequest['state'], ci?: 'passed' | 'failed' | 'pending', failing: string[] = []): PullRequest => ({ number: 12, url: 'https://x/pr/12', state, ...(ci ? { ci: { state: ci, failing } } : {}) })
const mgrFree = async (mg: Session) => {
  status(mg.id, 'waiting')
  await until('manager waits', () => mg.status === 'waiting')
}

let api: Session, web: Session, docs: Session, mgr: Session

test('setup: three sessions and the manager', async () => {
  api = await start('API', dirs.api)
  web = await start('Web', dirs.web)
  docs = await start('Docs', dirs.docs)
  await m.apply(cfg)
  mgr = m.session()!
  await until('manager runs', () => argv(mgr.id).length > 1)
  await mgrFree(mgr)
})

test('CI: red for one session and green for another reach the manager in one batch; the poll covers live open PRs only', async () => {
  prs.set(dirs.api, pr('open', 'pending'))
  prs.set(dirs.web, pr('open', 'pending'))
  await a.refreshGit(api)
  await a.refreshGit(web)
  // The new PRs are news, their first CI reading is not.
  await until('PR batch', () => messages(mgr.id).length === 1, 4000)
  assert.match(messages(mgr.id)[0], /PR #12 open/)
  assert.doesNotMatch(messages(mgr.id)[0], /CI/)
  await mgrFree(mgr)
  // The poll asks about both open PRs, and not about Docs (no PR).
  await until('planned', () => m.ciPlan().length === 2)
  assert.deepEqual(m.ciPlan().map((x) => x.session).sort(), [api.id, web.id].sort())
  const calls = ghCalls
  prs.set(dirs.api, pr('open', 'failed', ['lint']))
  prs.set(dirs.web, pr('open', 'passed'))
  await until('polled', () => api.pr?.ci?.state === 'failed' && web.pr?.ci?.state === 'passed')
  assert.ok(ghCalls - calls <= 2 + 2, 'one gh call per PR (plus the first look)')
  await until('one batch', () => messages(mgr.id).length === 2, 4000)
  const msg = messages(mgr.id)[1]
  assert.match(msg, /2 changes/)
  assert.match(msg, /"API".*CI failed: lint/)
  assert.match(msg, /"Web".*CI green/)
  // Unchanged: the next ask waits longer.
  await until('backed off', () => m.ciPlan().every((x) => (x.gap ?? 0) >= 1200), 4000)
})

test('board: a ticket moved and one created reach the manager as one batch; off, nothing is kept', async () => {
  await mgrFree(mgr)
  const before = messages(mgr.id).length
  const r = m.board([
    { tracker: 'demo', key: 'ACME-7', summary: 'Rate limits', kind: 'moved', column: 'Doing', assignee: null, dir: dirs.api },
    { tracker: 'demo', key: 'ACME-8', summary: 'Login page', kind: 'created', column: 'To do', assignee: null }
  ])
  assert.deepEqual(r.start, [], 'the column rule is off')
  await until('batch', () => messages(mgr.id).length === before + 1, 4000)
  assert.match(messages(mgr.id).at(-1)!, /Ticket "ACME-7 Rate limits": "moved to Doing"/)
  assert.match(messages(mgr.id).at(-1)!, /Ticket "ACME-8 Login page": "new in To do"/)
})

test('rules off by default: a merged idle session stays, a quiet one gets no nudge', async () => {
  prs.set(dirs.docs, pr('merged'))
  await a.refreshGit(docs)
  await sleep(300)
  assert.ok(!docs.archived)
  assert.equal(told.length, 0)
  assert.deepEqual(m.board([{ tracker: 'demo', key: 'ACME-9', summary: 'S', kind: 'moved', column: 'Ready', assignee: null, dir: dirs.api }]).start, [])
})

test('archiveMerged on: archived once, logged with why, toasted; Undo brings it back and resumes it', async () => {
  cfg = { ...cfg, rules: { ...cfg.rules, archiveMerged: true } }
  await m.apply(cfg)
  await until('archived', () => docs.archived === true)
  const act = told.at(-1)!
  assert.equal(act.rule, 'archiveMerged')
  assert.match(act.what, /archived Docs/)
  assert.match(act.why, /PR #12 was merged/)
  assert.equal(act.undo, 'unarchive')
  const log = (await m.http(['actions'], 'GET', async () => ({}), { app: true })).data as ManagerAction[]
  assert.equal(log[0].id, act.id)
  // Only the user takes it back.
  assert.equal((await m.http(['actions', act.id, 'undo'], 'POST', async () => ({}), { app: false, caller: mgr })).code, 403)
  await m.http(['actions', act.id, 'undo'], 'POST', async () => ({}), { app: true })
  assert.equal(docs.archived, false)
  await sleep(300)
  assert.ok(docs.running, 'resumed, and still running once the old process is gone')
  // The rule does not archive it again.
  a.update(docs, {})
  await sleep(200)
  assert.equal(docs.archived, false)
  assert.equal(told.filter((x) => x.rule === 'archiveMerged').length, 1)
  await assert.rejects(m.undo(act.id), /taken back already/)
})

test('nudgeStuck on: a quiet session gets one short message; Undo is not offered', async () => {
  cfg = { ...cfg, rules: { ...cfg.rules, nudgeStuck: true } }
  await m.apply(cfg)
  status(web.id, 'working')
  await until('web works', () => web.status === 'working')
  // A menu the prompt reader does not know: Enter would pick its first option, so no nudge.
  const show = (text: string) => writeFileSync(join(process.env.FAKE_DIR!, `${web.id}.show`), text)
  show('\x1b[2J\x1b[HPick a theme\r\n\r\n\u276f 1. Dark\r\n  2. Light\r\n')
  await until('menu drawn', () => a.menuOnScreen(web))
  web.stuck = { k: 'quiet', text: 'working, nothing new for 15+ min', since: '2026-12-11T10:00:00.000Z' }
  a.update(web, {})
  await sleep(300)
  assert.ok(!typed(web.id).includes(NUDGE_TEXT), 'not into a menu')
  show('\x1b[2J\x1b[H')
  await until('menu gone', () => !a.menuOnScreen(web))
  // The stuck sweep has taken the hand-set mark off meanwhile (the fake writes no transcript): the same spell again.
  a.update(web, { stuck: { k: 'quiet', text: 'working, nothing new for 15+ min', since: '2026-12-11T10:00:00.000Z' } })
  await until('nudged', () => typed(web.id).includes(NUDGE_TEXT))
  a.update(web, {})
  await sleep(200)
  assert.equal(typed(web.id).split(NUDGE_TEXT).length - 1, 1, 'once per spell')
  const act = told.at(-1)!
  assert.equal(act.rule, 'nudgeStuck')
  assert.equal(act.undo, null)
  web.stuck = null
  a.update(web, {})
})

test('say unlessAsking: nothing is typed while a prompt is up; it waits and goes in after it', async () => {
  web.ask = { title: 'Bash command', question: 'Do you want to proceed?', detail: null }
  a.say(web, 'held back', { unlessAsking: true })
  assert.deepEqual(a.outboxOf(web.id), ['held back'])
  assert.ok(!typed(web.id).includes('held back'))
  web.ask = null
  a.say(web, 'goes in', { unlessAsking: true })
  await until('typed', () => typed(web.id).includes('goes in'))
  assert.equal(typed(web.id).split('held back').length - 1, 1, 'the held one first, once')
  assert.ok(typed(web.id).indexOf('held back') < typed(web.id).indexOf('goes in'))
  assert.deepEqual(a.outboxOf(web.id), [])
})

test('ticketStart on: a move into the column starts one session for the ticket, logged; Undo stops and archives it', async () => {
  cfg = { ...cfg, rules: { ...cfg.rules, ticketStart: true }, ticketColumn: 'Ready for agent' }
  await m.apply(cfg)
  const move = { tracker: 'demo', key: 'ACME-11', summary: 'Export CSV', kind: 'moved' as const, column: 'Ready for agent', assignee: null }
  assert.deepEqual(m.board([{ ...move, dir: null }]).start, [], 'no folder known: a card, not a guess')
  const r = m.board([{ ...move, dir: dirs.api }])
  assert.deepEqual(r.start.map((x) => [x.key, x.dir]), [['ACME-11', dirs.api]])
  const s = await m.startByRule({ dir: dirs.api, key: 'ACME-11', prompt: '/ticket ACME-11', title: 'Export CSV' }, r.start[0].why)
  assert.equal(s.key, 'ACME-11')
  const act = told.at(-1)!
  assert.equal(act.rule, 'ticketStart')
  assert.equal(act.undo, 'stop-archive')
  assert.deepEqual(m.board([{ ...move, dir: dirs.api }]).start, [], 'it has a session now')
  await assert.rejects(m.startByRule({ dir: dirs.api, key: 'ACME-11' }, 'again'), /before/)
  await m.undo(act.id)
  assert.equal(s.archived, true)
  await until('stopped', () => !s.running)
  // Off again: a rule start is refused.
  cfg = { ...cfg, rules: { ...cfg.rules, ticketStart: false } }
  await m.apply(cfg)
  await assert.rejects(m.startByRule({ dir: dirs.api, key: 'ACME-12' }, 'x'), /off/)
})

test('away brief: none when nothing happened; after an event one ask, and its answer becomes the card', async () => {
  await mgrFree(mgr)
  // Let what is pending go out first.
  await sleep(1200)
  assert.deepEqual(m.away(Date.now() - 5 * 60_000), { asked: false, why: 'not away long enough' })
  cfg = { ...cfg, awayMin: 1 }
  await m.apply(cfg)
  // The user left after everything above and comes back two minutes later: nothing happened meanwhile.
  const since = Date.now() + 1
  await sleep(5)
  skew = 2 * 60_000
  assert.deepEqual(m.away(since), { asked: false, why: 'nothing happened' })
  const before = messages(mgr.id).length
  // Docs finishes a turn while they are away.
  status(docs.id, 'working')
  await until('docs works', () => docs.status === 'working')
  status(docs.id, 'waiting')
  await until('docs waits', () => docs.status === 'waiting')
  assert.deepEqual(m.away(since), { asked: true })
  await until('asked', () => messages(mgr.id).length > before, 3000)
  const ask = messages(mgr.id).find((x) => /is back after 2 min away/.test(x))
  assert.ok(ask, 'the away ask was typed')
  assert.ok(m.sent.some((x) => x.away))
  // Its answer: the turn ends with a reply newer than the ask.
  status(mgr.id, 'working')
  await until('manager works', () => mgr.status === 'working')
  // Its reply, as Claude Code writes it: the daemon reads the last one at the turn's end.
  const path = transcriptPath(mgr.dir, mgr.id, mgr.configDir)
  mkdirSync(dirname(path), { recursive: true })
  const reply = { type: 'assistant', uuid: 'm-1', isSidechain: false, timestamp: new Date(Date.now() + skew).toISOString(), message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'API CI failed on lint.\nDocs finished.' }] } }
  appendFileSync(path, JSON.stringify(reply) + '\n')
  status(mgr.id, 'waiting')
  await until('card', () => !!mgr.awayBrief)
  await until('card text', () => mgr.awayBrief!.text.includes('\n'))
  assert.equal(mgr.awayBrief!.text, 'API CI failed on lint.\nDocs finished.', 'its lines as written')
  await m.http(['away'], 'DELETE', async () => ({}), { app: true })
  assert.equal(mgr.awayBrief, null)
  // The clock stays two minutes ahead: it never goes back.
})

test('costs: per project and day, each reply counted once, subagents included; a passed budget is news once', async () => {
  const at = new Date().toISOString()
  const rec = (id: string, out: number) => JSON.stringify({ type: 'assistant', timestamp: at, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 0, output_tokens: out } } })
  const path = transcriptPath(api.dir, api.id, api.configDir)
  mkdirSync(dirname(path), { recursive: true })
  // One reply written as three records (one per content block), and a second reply.
  appendFileSync(path, [rec('m1', 100_000), rec('m1', 100_000), rec('m1', 100_000), rec('m2', 50_000)].join('\n') + '\n')
  const sub = join(path.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.jsonl')
  mkdirSync(dirname(sub), { recursive: true })
  writeFileSync(sub, rec('m3', 50_000) + '\n')
  const c = await m.costs(1)
  const today = dayOf(Date.now() + skew)
  const p = c.projects.find((x) => x.id === 'p-api')!
  assert.equal(p.days[today].tokens, 200_000)
  // 200k output at $20 per million.
  assert.equal(Math.round(p.days[today].usd * 100), 400)
  // The same spend under the session's account, for the usage tool.
  assert.equal(api.account, 'only')
  assert.equal(c.accounts.only[today].tokens, 200_000)
  // Read again: the same, from the file's end only.
  assert.equal((await m.costs(1)).projects.find((x) => x.id === 'p-api')!.days[today].tokens, 200_000)
  await mgrFree(mgr)
  const before = messages(mgr.id).length
  cfg = { ...cfg, budgets: { 'p-api': 3 } }
  await m.apply(cfg)
  await m.checkBudgets()
  await m.checkBudgets()
  await until('budget batch', () => messages(mgr.id).length === before + 1, 4000)
  assert.match(messages(mgr.id).at(-1)!, /Project "acme-api" passed its daily budget: about \$4\.00 of \$3\.00/)
  await sleep(1000)
  assert.equal(messages(mgr.id).length, before + 1, 'once a day')
})

test('dispatch: a start proposal can name a ticket; the card gets its key, Start links it in the app', async () => {
  const p = await m.propose(mgr, { action: 'start', title: 'Export CSV', brief: 'Build the CSV export of ACME-11.', dir: dirs.api, ticket: 'acme-11' })
  assert.equal(p.key, 'ACME-11')
  assert.equal(p.dir, dirs.api)
  await assert.rejects(m.propose(mgr, { action: 'start', title: 'X', brief: 'Y', dir: dirs.api, ticket: 'not a key' }), /ticket/)
  const plain = await m.propose(mgr, { action: 'start', title: 'Docs pass', brief: 'Tidy the docs.', dir: dirs.docs })
  assert.equal(plain.key, undefined)
})

test('daily: the first open of the day asks the manager once; later opens and a refresh keep its plan; Regenerate asks again', async () => {
  await mgrFree(mgr)
  await sleep(1200)
  const asks = () => messages(mgr.id).filter((x) => /opened today's Daily overview/.test(x)).length
  const d1 = await m.daily([])
  assert.equal(d1.planState, 'asked')
  await until('plan asked', () => asks() === 1, 3000)
  assert.match(messages(mgr.id).at(-1)!, /3 to 5 items/)
  // Open again while it writes: no second ask.
  assert.equal((await m.daily([])).planState, 'asked')
  // Its answer, as Claude Code writes it.
  status(mgr.id, 'working')
  await until('manager works', () => mgr.status === 'working')
  const path = transcriptPath(mgr.dir, mgr.id, mgr.configDir)
  const reply = { type: 'assistant', uuid: 'm-2', isSidechain: false, timestamp: new Date(Date.now() + skew).toISOString(), message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: '1. Fix the lint failure on API: CI is red\n2. Review Export CSV: it waits for you' }] } }
  appendFileSync(path, JSON.stringify(reply) + '\n')
  status(mgr.id, 'waiting')
  let d2 = await m.daily([])
  for (let end = Date.now() + 4000; !d2.plan && Date.now() < end; await sleep(50)) d2 = await m.daily([])
  assert.deepEqual(d2.plan?.items.map((i) => i.text), ['Fix the lint failure on API', 'Review Export CSV'])
  assert.equal(d2.planState, 'none')
  // Kept on disk for the day.
  assert.ok(existsSync(join(m.dir, 'daily', `${d2.day}.json`)))
  // A later open: yesterday as kept, today read again (here: a session now waits at a prompt).
  web.ask = { title: 'Bash command', question: 'Do you want to proceed?', detail: null }
  a.update(web, {})
  const later = await m.daily([])
  assert.equal(later.builtAt, d2.builtAt)
  assert.ok(later.today.inbox.some((i) => i.id === web.id), 'today is fresh')
  web.ask = null
  a.update(web, {})
  const d3 = await m.daily([], true)
  assert.equal(d3.plan?.items.length, 2, 'a refresh keeps the plan')
  await sleep(300)
  assert.equal(asks(), 1, 'one turn for the day')
  await m.dailyPlan()
  await until('asked again', () => asks() === 2, 3000)
})

test('off: no CI poll, board changes dropped, no away brief', async () => {
  cfg = { ...cfg, on: false }
  await m.apply(cfg)
  await until('off', () => !mgr.running)
  assert.deepEqual(m.ciPlan(), [])
  assert.deepEqual(m.board([{ tracker: 'demo', key: 'ACME-20', summary: 'S', kind: 'created', column: 'To do', assignee: null }]), { start: [] })
  assert.equal(m.away(Date.now() - 60 * 60_000).asked, false)
  // The Daily data still comes; its plan waits for the manager.
  const before = messages(mgr.id).length
  const d = await m.dailyPlan()
  assert.equal(d.planState, d.plan ? 'none' : 'off')
  await sleep(300)
  assert.equal(messages(mgr.id).length, before)
})
