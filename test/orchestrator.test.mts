// Helpers of any session: gates, queue, roster and notes as pure functions, then the daemon with a fake claude
// that records its arguments and what is typed into it (role prompt and hooks on start and resume, the queue,
// ask_lead and its answers, notes for attention and opened gates, archive rules, sessions saved as orchestrators).
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  HARD_MAX,
  holdsSlot,
  kindOf,
  migrateSession,
  parseGates,
  renderPrompt,
  toStart
} from '../shared/helpers.mts'
import { isHelperNote, withoutBrief } from '../shared/subsessions.mts'
import { summarizeChecks } from '../daemon/git.mts'
import { roleArgs } from '../daemon/claude-cli.mts'
import { capItems, toolsFor } from '../daemon/mcp.mts'
import { REVIEW_TOOL_NAMES } from '../daemon/review-mcp.mts'
import { SESSION_TOOL_NAMES } from '../shared/session-tools.mts'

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

test('queue: a slot frees when a helper is verified, stopped or archived; `after` waits for verified or archived', () => {
  const a = mk('a')
  const b = mk('b', { running: false, queued: { after: [], model: null, effort: null, base: null, worktree: false }, createdAt: '2026-01-01T10:00:01Z' })
  const c = mk('c', { running: false, queued: { after: ['a'], model: null, effort: null, base: null, worktree: false }, createdAt: '2026-01-01T10:00:02Z' })
  assert.equal(holdsSlot(a), true)
  assert.equal(holdsSlot(b), false, 'a queued helper holds no slot')
  assert.deepEqual(toStart([a, b, c], 1), [], 'the one slot is taken')
  assert.deepEqual(
    toStart([a, b, c], 2).map((x) => x.id),
    ['b'],
    'c waits for a'
  )
  a.status = 'waiting'
  assert.deepEqual(
    toStart([a, b, c], 2).map((x) => x.id),
    ['b'],
    'a reported but is not verified: still holds its slot, c still waits'
  )
  a.verified = { at, evidence: 'PR #1 merged' }
  assert.deepEqual(
    toStart([a, b, c], 1).map((x) => x.id),
    ['b'],
    'oldest first'
  )
  assert.deepEqual(
    toStart([a, b, c], 2).map((x) => x.id),
    ['b', 'c']
  )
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
  const q = mk('q', { running: false, queued: { after: ['w'], model: null, effort: null, base: null, worktree: false } })
  const w = mk('w', { name: 'API', kind: 'helper', parent: 'lead', branch: 'feat/api', pr: { number: 4, url: 'u', state: 'open' } })
  const r = mk('r', { status: 'waiting', last: { text: 'PR #5 merged, CI green.', at }, pr: { number: 5, url: 'u', state: 'open' } })
  const v = mk('v', { status: 'waiting', verified: { at, evidence: 'PR #6 merged' } })
  const asking = mk('k', { asking: { id: '1', question: 'Which DB?', gate: null, at } })
  const att = mk('t', { status: 'attention' })
  assert.deepEqual([q, w, r, v, asking, att].map(crewState), ['queued', 'working', 'reported', 'verified', 'asking', 'attention'])
  assert.equal(claimsMerge(r), true)
  assert.equal(claimsMerge(v), false)
  const text = crewText(lead, [w, q, r])
  assert.match(text, new RegExp(`^Helpers of "Ship v2" \\(lead\\): 2 of ${HARD_MAX} running\\.`))
  assert.match(text, /- API \(w\) working · claude · branch feat\/api · PR #4 open/)
  assert.match(text, /q \(q\) queued · claude · after w/)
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
    'projects',
    'project_create',
    'project_update',
    'project_delete',
    'move_session',
    ...SESSION_TOOL_NAMES
  ])
  assert.ok(!names('plain').includes('ask_lead'))
  assert.deepEqual(names('helper'), ['sessions', 'read_session', 'ask_lead', 'archive_self', 'rename_session', 'show_in_panel', 'projects', ...SESSION_TOOL_NAMES], 'a helper cannot start sessions or change projects')
  assert.ok(!toolsFor('plain', ['notify', 'open_view']).some((t) => t.name === 'notify' || t.name === 'open_view'), 'a session tool turned off is not listed')
  assert.ok(!toolsFor('plain').some((t) => t.name === 'set_progress' || t.name === 'wake_me'), 'set_progress and wake_me are gone')
  // The session picks the helper's agent, model, account, worktree and order itself.
  const start = toolsFor('plain').find((t) => t.name === 'start_helper')!
  for (const k of ['agent', 'model', 'effort', 'account', 'worktree', 'after', 'base', 'gates']) assert.ok(k in start.inputSchema.properties, k)
  assert.match(start.description, /instead of a subagent/)
  assert.match(start.description, new RegExp(`At most ${HARD_MAX} run at once`))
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
const fake = join(tmp, 'claude')
// Records its arguments (one launch per line) and everything typed into it.
writeFileSync(
  fake,
  `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE_DIR/$LARP_SESSION.args"\n` +
    // A brief with FAIL_AT_START in it: the process prints an error and exits, as a CLI that refuses its flags does.
    `case "$*" in *FAIL_AT_START*) printf 'Starting\\n\\nError: Settings file not found: /nope.json\\n'; exit 1;; esac\n` +
    `stty raw -echo 2>/dev/null\nexec cat >> "$FAKE_DIR/$LARP_SESSION.in"\n`
)
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude: fake,
  remoteControl: false,
  args: [],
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
  rmSync(tmp, { recursive: true, force: true })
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
test('daemon: an orchestrator saved in sessions.json loads as a plain session with its helpers, gates and queue', async () => {
  // A registry as an older daemon left it: an orchestrator that ran with subagents only, a helper with a gate log
  // and one queued behind it.
  const lead = mk('old-lead', { kind: 'orchestrator' as Session['kind'], name: 'Old lead', dir: repo, running: false, status: 'waiting', ...({ maxHelpers: 2, delegation: 'subagents-only' } as object) })
  const gates = DEFAULT_GATES.map((g) => ({ ...g, open: null }))
  const h = mk('old-helper', { kind: 'helper', parent: 'old-lead', dir: repo, running: false, status: 'waiting', gates, gateLog: [{ gate: 'merge', by: 'user', words: 'Go', at }], verified: { at, evidence: 'PR #1 merged' } })
  const q = mk('old-queued', { kind: 'helper', parent: 'old-lead', dir: repo, running: false, status: 'new', gates, queued: { after: ['old-helper'], model: null, effort: null, base: null, worktree: false } })
  mkdirSync(STATE, { recursive: true })
  writeFileSync(join(STATE, 'sessions.json'), JSON.stringify([q, h, lead]))
  const a = await daemon()
  const l = a.find('old-lead')!
  assert.equal(l.kind, undefined)
  assert.ok(!('maxHelpers' in l) && !('delegation' in l))
  assert.equal(kindOf(l), 'plain')
  assert.deepEqual(a.helpers(l).map((x) => x.id).sort(), ['old-helper', 'old-queued'], 'its helpers stay attached')
  assert.equal(a.find('old-helper')!.gateLog?.length, 1, 'the gate log stays')
  await until('the queued helper starts: what it waited for is verified', () => !!a.find('old-queued')!.running)
  const saved = JSON.parse(readFileSync(join(STATE, 'sessions.json'), 'utf8')) as Session[]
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

test(`daemon: past ${HARD_MAX} running helpers the rest queue, also after what they wait for, and start once it is verified`, async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const one = await a.start({ dir: repo, parent: lead.id, prompt: 'one' })
  const others = []
  for (let i = 1; i < HARD_MAX; i++) others.push(await a.start({ dir: repo, parent: lead.id, prompt: `filler ${i}` }))
  const two = await a.start({ dir: repo, parent: lead.id, prompt: 'two' })
  const three = await a.start({ dir: repo, parent: lead.id, prompt: 'three', after: [two.id] })
  assert.equal(one.running, true)
  assert.ok(others.every((o) => o.running))
  assert.ok(two.queued && !two.running, 'no free slot')
  assert.deepEqual(three.queued?.after, [two.id])
  assert.match(a.crew(lead), new RegExp(`${HARD_MAX} of ${HARD_MAX} running`))

  assert.throws(() => a.archiveHelper(one), /not verified/)
  a.verify(one, 'PR #1 merged, CI green')
  await until('two started', () => two.running && !two.queued)
  assert.ok(three.queued, 'three waits for two, not for a slot')
  a.archiveHelper(two, true, 'the user dropped it')
  assert.equal(two.archiveReason, 'the user dropped it')
  await until('three started', () => three.running && !three.queued)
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

test('daemon: a helper whose CLI exits at start keeps the code and its last lines, and its lead hears why', async () => {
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
