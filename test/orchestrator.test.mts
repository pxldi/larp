// Helpers of any session: gates, roster and notes as pure functions, then the daemon with a fake claude that
// records its arguments and what is typed into it (role prompt and hooks on start and resume, no cap on running
// helpers, ask_lead and its answers, notes for attention and opened gates, archive rules, sessions saved as
// orchestrators or with queued helpers).
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import {
  askNote,
  attentionNote,
  claimsMerge,
  crewState,
  crewText,
  DEFAULT_GATES,
  gateFor,
  gateOpenedNote,
  kindOf,
  migrateSession,
  parseGates,
  renderPrompt,
  savedQueue
} from '../shared/helpers.mts'
import { isHelperNote, withoutBrief } from '../shared/subsessions.mts'
import { summarizeChecks } from '../daemon/git.mts'
import { roleArgs } from '../daemon/claude-cli.mts'
import { capItems, toolsFor } from '../daemon/mcp.mts'
import { REVIEW_TOOL_NAMES } from '../daemon/review-mcp.mts'
import { SESSION_TOOL_NAMES } from '../shared/session-tools.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

const at = '2026-01-01T10:00:00Z'
const mk = (id: string, p: Partial<Session> = {}): Session => ({
  id,
  key: null,
  name: id,
  dir: '/repo',
  prompt: null,
  createdAt: at,
  status: 'working',
  statusAt: null,
  running: true,
  remote: null,
  ...p
})

test('gates: merges only while another helper works in the repo; pushes to main and deploys always', () => {
  const merge = 'gh pr merge 12 --squash'
  assert.equal(gateFor(merge, DEFAULT_GATES, false), null, 'alone in the repo: merging is the standing rule')
  assert.equal(gateFor(merge, DEFAULT_GATES, true)?.name, 'merge')
  assert.equal(gateFor('git push origin main', DEFAULT_GATES, false)?.name, 'push-main')
  assert.equal(gateFor('git push -u origin feat/login', DEFAULT_GATES, false), null)
  assert.equal(gateFor('kubectl apply -f x.yaml', DEFAULT_GATES, false)?.name, 'kubectl')
  assert.equal(gateFor('kubectl get pods', DEFAULT_GATES, false), null)
  assert.equal(gateFor('gh release create v1', DEFAULT_GATES, false)?.name, 'release')
  const extra = parseGates([{ name: 'db', pattern: 'psql .*DROP' }, 'terraform apply', { name: 'bad', pattern: '(' }, 7])
  assert.deepEqual(
    extra.map((g) => g.name),
    ['db', 'terraform apply'],
    'a broken pattern is dropped'
  )
  assert.equal(gateFor('psql -c "DROP TABLE x"', extra, false)?.name, 'db')
})

test('a helper saved in the queue (before 2026-12-11) keeps its start settings; the queue fields go', () => {
  const q = { after: ['a'], model: 'sonnet', effort: 'high', base: 'dev', worktree: true, title: 'API' }
  const s = mk('q', { running: false, ...({ queued: q, startError: { at, message: 'x' } } as object) })
  assert.deepEqual(savedQueue(s), { model: 'sonnet', effort: 'high', base: 'dev', worktree: true, title: 'API' })
  assert.equal(migrateSession(s), true)
  assert.ok(!('queued' in s) && !('startError' in s), JSON.stringify(s))
  assert.equal(savedQueue(s), null)
  assert.equal(savedQueue(mk('n', { ...({ queued: null } as object) })), null)
})

test('kinds: an orchestrator saved before 2026-12-11 loads as a plain session; unknown kinds stay as they are', () => {
  const old = mk('lead', { kind: 'orchestrator' as Session['kind'], ...({ maxHelpers: 3, delegation: 'subagents-only' } as object) })
  assert.equal(kindOf(old), 'plain')
  assert.equal(migrateSession(old), true)
  assert.ok(!('kind' in old) && !('maxHelpers' in old) && !('delegation' in old), JSON.stringify(old))
  assert.equal(migrateSession(old), false, 'once')
  assert.equal(kindOf(mk('h', { parent: 'lead' })), 'helper')
  assert.equal(kindOf(mk('h', { kind: 'helper', parent: 'lead' })), 'helper')
  assert.equal(kindOf(mk('m', { kind: 'manager' })), 'manager', 'a kind added later is kept')
  assert.equal(names('manager').includes('start_helper'), true, 'and gets what a plain session gets')
})

test('crew: states, the roster block and a report that claims a merge LARP does not see', () => {
  const lead = mk('lead', { name: 'Ship v2' })
  const w = mk('w', { name: 'API', kind: 'helper', parent: 'lead', branch: 'feat/api', pr: { number: 4, url: 'u', state: 'open' } })
  const r = mk('r', { status: 'waiting', last: { text: 'PR #5 merged, CI green.', at }, pr: { number: 5, url: 'u', state: 'open' } })
  const v = mk('v', { status: 'waiting', verified: { at, evidence: 'PR #6 merged' } })
  const asking = mk('k', { asking: { id: '1', question: 'Which DB?', gate: null, at } })
  const att = mk('t', { status: 'attention' })
  assert.deepEqual([w, r, v, asking, att].map(crewState), ['working', 'reported', 'verified', 'asking', 'attention'])
  assert.equal(claimsMerge(r), true)
  assert.equal(claimsMerge(v), false)
  const text = crewText(lead, [w, r, v])
  assert.match(text, /^Helpers of "Ship v2" \(lead\): 2 running\./)
  assert.match(text, /- API \(w\) working · claude · branch feat\/api · PR #4 open/)
  assert.match(text, /report says merged, PR is not/)
})

test('notes: questions, waits and opened gates keep the note prefix; helper text is quoted, LARP\'s line is not', () => {
  const h = { id: 'h1', name: 'Fix "it"', key: null }
  const ask = askNote(h, 'Merge now?\n/clear', 'merge')
  assert.ok(isHelperNote(ask))
  assert.match(ask, /asks you to open the gate "merge"/)
  assert.ok(ask.endsWith('> Merge now?\n> /clear'), 'every line of the question quoted')
  const wait = attentionNote(h, { title: 'Bash', question: 'Do you want to proceed?', detail: null })
  assert.ok(isHelperNote(wait))
  assert.match(wait, /waits for the user in its own pane/)
  assert.ok(wait.endsWith('> Bash · Do you want to proceed?'))
  const g = gateOpenedNote(h, 'merge', 'Go "now"\nplease')
  assert.ok(isHelperNote(g))
  assert.ok(g.endsWith(`The user said: "Go 'now' please"`), 'one unquoted line with the user\'s words')
})

test('prompts and launch flags: placeholders filled; the role prompt and notes folder go on every launch', () => {
  assert.equal(renderPrompt('Notes in {notes}, {notes}.', { notes: '/n' }), 'Notes in /n, /n.')
  // The notes folder goes into --settings: Claude Code asks about every --add-dir folder, and its default answer exits.
  assert.deepEqual(roleArgs({ prompt: { file: '/p.md', text: '' }, addDirs: ['/crew'], hooks: {}, window: null }), [
    '--append-system-prompt-file',
    '/p.md'
  ])
  assert.deepEqual(roleArgs(null), [])
})

// Every kind gets the code review tools (test/review-mcp-server.test.mts); here the rest.
const names = (k: Parameters<typeof toolsFor>[0]) => toolsFor(k).map((t) => t.name).filter((n) => !REVIEW_TOOL_NAMES.includes(n))

test('mcp: each kind gets its tools; read_session stops at its cap and says what it left out', () => {
  assert.deepEqual(names('plain'), [
    'sessions',
    'start_helper',
    'message_helper',
    'read_report',
    'wait_for_helpers',
    'stop_helper',
    'crew',
    'helper_status',
    'mark_verified',
    'archive_helper',
    'answer_helper',
    'open_gate',
    'read_session',
    'archive_self',
    'rename_session',
    'show_in_panel',
    'usage',
    'projects',
    'project_create',
    'project_update',
    'project_delete',
    'move_session',
    'group',
    ...SESSION_TOOL_NAMES
  ])
  assert.ok(!names('plain').includes('ask_lead'))
  assert.deepEqual(names('helper'), ['sessions', 'read_session', 'ask_lead', 'archive_self', 'rename_session', 'show_in_panel', 'usage', 'projects', ...SESSION_TOOL_NAMES], 'a helper cannot start sessions or change projects')
  assert.ok(!toolsFor('plain', ['notify', 'open_view']).some((t) => t.name === 'notify' || t.name === 'open_view'), 'a session tool turned off is not listed')
  assert.ok(!toolsFor('plain').some((t) => t.name === 'set_progress' || t.name === 'wake_me'), 'set_progress and wake_me are gone')
  // The session picks the helper's agent, model, account and worktree itself; every helper starts at once.
  const start = toolsFor('plain').find((t) => t.name === 'start_helper')!
  for (const k of ['agent', 'model', 'effort', 'account', 'worktree', 'base', 'gates']) assert.ok(k in start.inputSchema.properties, k)
  assert.ok(!('after' in start.inputSchema.properties), 'no queue to wait in')
  assert.match(start.description, /instead of a subagent/)
  assert.match(start.description, /It starts at once\./)
  assert.doesNotMatch(JSON.stringify(toolsFor('plain')), /queue/i)
  assert.equal((start.inputSchema.properties.account as { enum?: string[] }).enum, undefined, 'one account: no list')
  const two = toolsFor('plain', [], ['work', 'home']).find((t) => t.name === 'start_helper')!
  assert.deepEqual((two.inputSchema.properties.account as { enum?: string[] }).enum, ['work', 'home'])
  const rows = Array.from({ length: 10 }, (_, i) => ({ assistant: `${i}`.repeat(100) }))
  const capped = capItems(rows, 450)
  assert.deepEqual(capped[0], { note: '7 earlier items left out; read_session with full: true shows them' })
  assert.equal(capped.length, 4)
  assert.deepEqual(capped.at(-1), rows[9], 'the newest stay')
})

test('checks: gh buckets as counts with the failing names', () => {
  assert.deepEqual(
    summarizeChecks([
      { name: 'check', bucket: 'pass' },
      { name: 'lint', bucket: 'fail' },
      { name: 'e2e', bucket: 'pending' },
      { name: 'old', state: 'SUCCESS' }
    ]),
    { passed: 2, failed: 1, pending: 1, failing: ['lint'] }
  )
})

test('brief: an agy helper\'s first prompt carries its rules before the brief, and still counts as the brief', () => {
  const items: TranscriptItem[] = [{ k: 'user', id: 'u1', at, text: 'You are a helper …\n\n---\n\nFix the login form' }]
  assert.deepEqual(withoutBrief(items, 'Fix the login form'), [])
})

// ---- The daemon ----------------------------------------------------------------------------------------------

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE, crewDir } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
// Records its arguments (one launch per line) and everything typed into it. A brief with FAIL_AT_START in it:
// the process prints an error and exits, as a CLI that refuses its flags does.
const fake = fakeCli(tmp, {
  argsLine: '$FAKE_DIR/$LARP_SESSION.args',
  failIf: { has: 'FAIL_AT_START', out: 'Starting\n\nError: Settings file not found: /nope.json\n', code: 1 },
  input: '$FAKE_DIR/$LARP_SESSION.in'
})
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude: fake.command,
  remoteControl: false,
  args: fake.args,
  autoCompactWindow: 250_000,
  model: 'opus',
  effort: 'medium',
  accounts: async () => [account],
  git: { branch: async () => 'feat/x', pr: async () => null },
  noteDelays: [30, 150, 400],
  settleMs: 0,
  attentionMs: 50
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
const settings = (id: string) => JSON.parse(readFileSync(join(STATE, `${id}.settings.json`), 'utf8'))

async function daemon(): Promise<InstanceType<typeof Sessions>> {
  const a = new Sessions(opts(), () => {})
  running.push(a)
  await a.load()
  return a
}

// First of the daemon tests: no other daemon in this process writes sessions.json yet.
test('daemon: an orchestrator saved in sessions.json loads as a plain session with its helpers and gates; queued helpers start', async () => {
  // A registry as an older daemon left it: an orchestrator that ran with subagents only, a helper with a gate log,
  // one queued behind it (from the hours a lead ran at most six) and one queued and then archived.
  const lead = mk('old-lead', { kind: 'orchestrator' as Session['kind'], name: 'Old lead', dir: repo, running: false, status: 'waiting', ...({ maxHelpers: 2, delegation: 'subagents-only' } as object) })
  const gates = DEFAULT_GATES.map((g) => ({ ...g, open: null }))
  const h = mk('old-helper', { kind: 'helper', parent: 'old-lead', dir: repo, running: false, status: 'waiting', gates, gateLog: [{ gate: 'merge', by: 'user', words: 'Go', at }] })
  const queued = (after: string[]) => ({ queued: { after, model: 'sonnet', effort: null, base: null, worktree: false } }) as object
  const q = mk('old-queued', { kind: 'helper', parent: 'old-lead', dir: repo, running: false, status: 'new', gates, ...queued(['old-helper']) })
  const dropped = mk('old-dropped', { kind: 'helper', parent: 'old-lead', dir: repo, running: false, status: 'new', gates, archived: true, ...queued([]) })
  mkdirSync(STATE, { recursive: true })
  writeFileSync(join(STATE, 'sessions.json'), JSON.stringify([dropped, q, h, lead]))
  const a = await daemon()
  const l = a.find('old-lead')!
  assert.equal(l.kind, undefined)
  assert.ok(!('maxHelpers' in l) && !('delegation' in l))
  assert.equal(kindOf(l), 'plain')
  assert.deepEqual(a.helpers(l).map((x) => x.id).sort(), ['old-dropped', 'old-helper', 'old-queued'], 'its helpers stay attached')
  assert.equal(a.find('old-helper')!.gateLog?.length, 1, 'the gate log stays')
  // There is no queue any more: it starts although what it waited for is not verified, with its saved model.
  await until('the queued helper starts', () => !!a.find('old-queued')!.running)
  await until('launched', () => launches('old-queued').length === 1)
  assert.match(launches('old-queued')[0], /--model sonnet/)
  assert.ok(!('queued' in a.find('old-queued')!))
  const gone = a.find('old-dropped')!
  assert.ok(!gone.running && !('queued' in gone), 'an archived one stays as it is, without its queue')
  assert.equal(launches('old-dropped').length, 0)
  let saved: Session[] = []
  await until('saved migrated', () => {
    saved = JSON.parse(readFileSync(join(STATE, 'sessions.json'), 'utf8')) as Session[]
    return !saved.some((x) => 'queued' in x)
  })
  assert.ok(!saved.some((x) => (x.kind as string) === 'orchestrator'), 'saved migrated')
  // A lead that ran with subagents only may start helpers now.
  const fresh = await a.start({ dir: repo, parent: 'old-lead', prompt: 'more' })
  assert.equal(fresh.kind, 'helper')
  assert.ok(fresh.gates?.length)
})

test('daemon: a session and its helper get their folder and hooks on start and on resume', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo, prompt: 'Ship v2' })
  assert.equal(lead.kind, undefined, 'a plain session')
  await until('lead launched', () => launches(lead.id).length === 1)
  const notes = crewDir(lead.id)
  assert.ok(launches(lead.id)[0].endsWith('-- Ship v2'))
  assert.ok(!launches(lead.id)[0].includes('--append-system-prompt-file'), 'no role prompt for a lead')
  assert.ok(!launches(lead.id)[0].includes('--add-dir'))
  assert.deepEqual(settings(lead.id).permissions.additionalDirectories, [notes], 'the notes folder is a workspace folder')
  const st = settings(lead.id)
  assert.equal(st.autoCompactWindow, 250_000, 'the daemon\'s window')
  assert.match(st.hooks.PreCompact[0].hooks[0].command, /hook\.mts' compact-brief/)
  assert.equal(st.hooks.SessionStart[0].matcher, 'compact')
  assert.equal(a.crew(lead), '', 'no helpers: the hooks say nothing')
  assert.equal(a.compactBrief(lead), '')

  const helper = await a.start({ dir: repo, parent: lead.id, prompt: 'Build the API', gates: [{ name: 'db', pattern: 'psql' }] })
  assert.equal(helper.kind, 'helper')
  assert.deepEqual(
    helper.gates!.map((g) => g.name),
    [...DEFAULT_GATES.map((g) => g.name), 'db'],
    'every helper gets the default gates'
  )
  await until('helper launched', () => launches(helper.id).length === 1)
  assert.deepEqual(settings(helper.id).permissions.additionalDirectories, [notes], 'the helper writes to the same notes folder')
  assert.ok(!launches(helper.id)[0].includes('--add-dir'))
  const helperPrompt = join(STATE, `${helper.id}.prompt.md`)
  assert.ok(launches(helper.id)[0].includes(`--append-system-prompt-file ${helperPrompt}`))
  assert.match(readFileSync(helperPrompt, 'utf8'), /call `ask_lead`/)
  assert.ok(readFileSync(helperPrompt, 'utf8').includes(notes), 'notes folder filled in')
  const gate = settings(helper.id).hooks.PreToolUse.find((h: { matcher?: string }) => h.matcher === 'Bash')
  assert.match(gate.hooks[0].command, /hook\.mts' gate/)
  assert.equal(settings(helper.id).autoCompactWindow, 250_000)
  assert.equal(settings(helper.id).hooks.PreCompact, undefined, 'a helper leads nobody')
  assert.match(a.crew(lead), /Helpers of "Ship v2"/)
  assert.match(a.compactBrief(lead), /^This session leads helper sessions/)

  // A user copy of the helper prompt replaces the shipped one, on resume too.
  mkdirSync(join(tmp, 'config', 'larp', 'prompts'), { recursive: true })
  writeFileSync(join(tmp, 'config', 'larp', 'prompts', 'helper.md'), 'My own helper rules, notes in {notes}.')
  a.kill(helper)
  await until('helper stopped', () => !helper.running)
  await a.resume(helper)
  await until('resumed', () => launches(helper.id).length === 2)
  assert.ok(launches(helper.id)[1].startsWith(`--resume ${helper.id}`))
  assert.ok(launches(helper.id)[1].includes(`--append-system-prompt-file ${helperPrompt}`), 'the prompt survives a compaction after a resume')
  assert.equal(readFileSync(helperPrompt, 'utf8'), `My own helper rules, notes in ${notes}.`)
  rmSync(join(tmp, 'config', 'larp', 'prompts'), { recursive: true })
  a.kill(lead)
  await until('lead stopped', () => !lead.running)
  await a.resume(lead)
  await until('lead resumed', () => launches(lead.id).length === 2)
  assert.match(settings(lead.id).hooks.PreCompact[0].hooks[0].command, /compact-brief/, 'on resume too')
  await assert.rejects(a.start({ dir: repo, parent: helper.id }), /cannot start helpers/)
})

test('daemon: a lead\'s helpers all start at once, with no cap', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const hs = []
  for (let i = 1; i <= 8; i++) hs.push(await a.start({ dir: repo, parent: lead.id, prompt: `helper ${i}` }))
  assert.ok(hs.every((h) => h.running), 'all eight run')
  for (const h of hs) await until(`${h.id} launched`, () => launches(h.id).length === 1)
  assert.match(a.crew(lead), /: 8 running\./)

  assert.throws(() => a.archiveHelper(hs[0]), /not verified/)
  a.verify(hs[0], 'PR #1 merged, CI green')
  assert.match(a.crew(lead), /: 7 running\./)
  a.archiveHelper(hs[1], true, 'the user dropped it')
  assert.equal(hs[1].archiveReason, 'the user dropped it')
})

test('daemon: ask_lead notes the lead; a waiting call gets the answer, a call that gave up gets it typed in', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')

  const id = a.ask(h, 'Postgres or SQLite?', null)
  await until('question typed into the lead', () => typed(lead.id).includes('asks you'))
  assert.ok(typed(lead.id).includes('> Postgres or SQLite?'))
  assert.deepEqual(a.pollAsk(h, id), { answer: null, gone: false })
  assert.equal(crewState(h), 'asking')
  assert.equal(a.answer(h, 'Postgres.'), 'tool')
  assert.deepEqual(a.pollAsk(h, id), { answer: 'Postgres.', gone: false })
  assert.equal(h.asking, null)
  assert.equal(typed(h.id), '', 'nothing typed into the helper')

  // The call gave up: the answer is typed in, marked as the lead's.
  const id2 = a.ask(h, 'And the port?', null)
  a.dropAsk(h, id2)
  assert.equal(a.answer(h, '5432'), 'typed')
  await until('answer typed into the helper', () => typed(h.id).includes('[larp] Your lead answers your question: 5432'))
  // message_helper with no question open types the text as it is.
  assert.equal(a.answer(h, 'Also add a test.', 'message'), 'typed')
  await until('message typed', () => typed(h.id).includes('Also add a test.'))
  assert.ok(!typed(h.id).includes('answers your question: Also'))
})

test('daemon: a helper that waits for the user gets a note to its lead', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'work' })
  status(lead.id, 'waiting')
  status(h.id, 'attention')
  await until('attention note typed', () => typed(lead.id).includes('waits for the user in its own pane'))
})

test('daemon: gates block until opened, let one command through, and the user\'s opening is noted to the lead', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'api' })
  const other = join(tmp, 'other')
  mkdirSync(other, { recursive: true })
  const elsewhere = await a.start({ dir: other, parent: lead.id, prompt: 'docs' })
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')

  assert.equal((await a.gate(h, 'gh pr merge 3')).blocked, false, 'no other helper in this repo')
  const twin = await a.start({ dir: repo, parent: lead.id, prompt: 'tests' })
  const blocked = await a.gate(h, 'gh pr merge 3')
  assert.equal(blocked.blocked, true)
  assert.match(blocked.message!, /gated \(merge\).*ask_lead with gate="merge"/)
  assert.equal((await a.gate(elsewhere, 'gh pr merge 9')).blocked, false, 'the other repo has no second helper')
  assert.equal((await a.gate(h, 'git push origin main')).blocked, true)

  const id = a.ask(h, 'May I merge #3?', 'merge')
  a.pollAsk(h, id)
  a.openGate(h, 'merge', 'Go, merge it', 'user')
  assert.deepEqual(a.pollAsk(h, id), { answer: 'The gate "merge" is open for one run. The user said: "Go, merge it"', gone: false })
  await until('gate note typed into the lead', () => typed(lead.id).includes('The user said: "Go, merge it"'))
  assert.equal((await a.gate(h, 'gh pr merge 3')).blocked, false, 'one run')
  assert.equal((await a.gate(h, 'gh pr merge 3')).blocked, true, 'then shut again')
  assert.throws(() => a.openGate(h, 'nope', 'go', 'lead'), /no gate/)

  // Hold on a gate card: the question gets a no, the gate stays shut, the lead learns it.
  const held = a.ask(h, 'May I push to main?', 'push-main')
  a.pollAsk(h, held)
  a.holdGate(h, 'push-main', 'Not before the review')
  assert.match(a.pollAsk(h, held).answer!, /holds the gate "push-main": do not run it.*Not before the review/)
  assert.equal((await a.gate(h, 'git push origin main')).blocked, true)
  await until('hold note typed into the lead', () => typed(lead.id).includes('held the gate "push-main"'))

  a.verify(twin, 'done')
  assert.equal((await a.gate(h, 'gh pr merge 3')).blocked, false, 'the twin is settled')
  a.openGate(h, 'push-main', 'Go', 'lead')
  a.verify(h, 'checked')
  assert.equal(h.gates!.find((g) => g.name === 'push-main')!.open, null, 'verify shuts a gate it never used')
})

test('daemon: a helper whose CLI exits at start keeps the code and its last lines, and its lead hears why', { skip: process.platform === 'win32' && 'a fake CLI that exits by itself leaves this file with a failing exit code on Windows (open)' }, async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')
  const h = await a.start({ dir: repo, parent: lead.id, key: 'DEMO-2', prompt: 'FAIL_AT_START: build the thing' })
  await until('exit recorded', () => !!h.exit)
  assert.equal(h.running, false)
  assert.equal(h.exit!.code, 1)
  assert.ok(h.exit!.lines.includes('Error: Settings file not found: /nope.json'), h.exit!.lines.join('|'))
  assert.equal(crewState(h), 'failed')
  assert.match(crewText(lead, [h]), /DEMO-2 .* failed .*exited with code 1.*Error: Settings file not found/)
  await until('exit note typed into the lead', () => typed(lead.id).includes('exited at start'))
  const note = typed(lead.id)
  assert.ok(note.includes('"DEMO-2"'))
  assert.ok(note.includes('The likely reason: "Error: Settings file not found: /nope.json"'))
  assert.ok(note.includes('> Error: Settings file not found'), 'its terminal is quoted')

  // It never had a conversation, so a resume starts it anew with its brief; that clears the exit. A process
  // LARP stops itself leaves no exit and sends no note.
  h.prompt = 'work'
  await a.resume(h)
  await until('started anew', () => launches(h.id).length === 2)
  assert.match(launches(h.id)[1], /--session-id .* -- work$/)
  assert.equal(h.exit, null)
  await until('resumed', () => h.running)
  a.kill(h)
  await until('stopped', () => !h.running)
  await sleep(100)
  assert.equal(h.exit, null)
  assert.equal(crewState(h), 'stopped')
})

test('merge claim: the report must say it was merged, not that it was not', async () => {
  const { saysMerged } = await import('../shared/helpers.mts')
  for (const t of ['PR #11 merged, CI green', 'Merged.', 'PR gemergt', 'PR #3 merged; package not marked done', 'Done, merged into main'])
    assert.equal(saysMerged(t), true, t)
  for (const t of [
    'PR #11 (not merged, package not marked done)',
    'Not yet merged.',
    "It hasn't been merged",
    'unmerged branch',
    'Opened the PR without merging',
    'PR offen, noch nicht gemergt',
    'Ready to be merged once CI is green',
    'Will be merged after review',
    'I merged main into my branch and fixed conflicts',
    'Merged origin/main, tests pass'
  ])
    assert.equal(saysMerged(t), false, t)
  const h = mk('n', { status: 'waiting', last: { text: 'PR #11 (not merged, package not marked done)', at }, pr: { number: 11, url: 'u', state: 'open' } })
  assert.equal(claimsMerge(h), false)
  assert.doesNotMatch(crewText(mk('lead'), [h]), /report says merged/)
})
