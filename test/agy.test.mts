// Antigravity CLI (agy) sessions: its transcript as chat items, its screen's prompts, the status from status line,
// OSC 9 and hooks, the status line copy without personal fields, and the daemon running a fake agy (arguments,
// the per-session --add-dir folder, resume by conversation id, status, helpers, removal).
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import { agentOf } from '../shared/agent-kind.mts'
import { agyKeysFor, readAgyScreen } from '../shared/agy-screen.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { TaskList } from '../shared/tasks.mts'
import { parseModels } from '../daemon/agent-info.mts'
import { agyHook, agyOsc, agyStatus } from '../daemon/agy-cli.mts'
import { footer, pickLine } from '../daemon/agy-line.mts'
import { agyLastReply, agyParser, agyTranscriptPath, userText } from '../daemon/agy-transcript.mts'
import { parseLines } from '../daemon/transcript.mts'
import { rmTmp } from './rm-tmp.mts'

// agy has no Windows build to fake yet, and its fakes here are sh scripts.
const LINUX_ONLY = { skip: process.platform === 'win32' && 'agy is Linux-only for now' }

const FIX = join(import.meta.dirname, 'fixtures/agy')
const screen = (name: string): string[] => readFileSync(join(FIX, `screen-${name}.txt`), 'utf8').split('\n')
const fixture = readFileSync(join(FIX, 'transcript_full.jsonl'), 'utf8').split('\n').filter(Boolean)

test('agy transcript: the prompt without the tags agy wraps it in', () => {
  assert.equal(userText('<USER_REQUEST>\nfix it\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>'), 'fix it')
  assert.equal(userText('plain'), 'plain')
})

test('agy transcript: calls under the names the chat draws, results paired with calls by order', () => {
  const items = parseLines(fixture, agyParser())
  const users = items.filter((i) => i.k === 'user')
  assert.equal(users[0].k === 'user' && users[0].text, 'Run the shell command: git log --oneline -3   Then say done.')
  const bash = items.find((i): i is Extract<TranscriptItem, { k: 'tool' }> => i.k === 'tool' && i.tool === 'Bash')!
  assert.deepEqual(bash.args, { command: 'git log --oneline -3', description: 'Git log check' })
  assert.equal(bash.summary, 'Git log check')
  const res = items.find((i) => i.k === 'result' && i.id === bash.id)
  assert.ok(res?.k === 'result' && res.ok && res.text.startsWith('Command exited with code 0.'), 'the "Created At" lines are gone')
  // Two calls in one response: each result goes to its own call, in order.
  const two = items.filter((i): i is Extract<TranscriptItem, { k: 'tool' }> => i.k === 'tool' && i.id.startsWith('s9:'))
  assert.deepEqual(two.map((t) => t.tool), ['Read', 'Bash'])
  const r9 = items.filter((i) => i.k === 'result' && i.id.startsWith('s9:'))
  assert.deepEqual(r9.map((r) => r.id), ['s9:0', 's9:1'])
  assert.match(r9[0].k === 'result' ? r9[0].text : '', /def add/)
  const edit = items.find((i) => i.k === 'tool' && i.tool === 'Edit')
  assert.ok(edit?.k === 'tool' && typeof edit.args.old_string === 'string' && typeof edit.args.new_string === 'string', 'edits become diffs')
  const usage = items.find((i) => i.k === 'usage')
  assert.ok(usage?.k === 'usage' && usage.context > 9000 && usage.model === 'gemini-4-neon-high')
})

test('agy transcript: a question and its answer as AskUserQuestion, the step list as the task list', () => {
  const items = parseLines(fixture, agyParser())
  const q = items.find((i) => i.k === 'tool' && i.tool === 'AskUserQuestion')
  assert.ok(q?.k === 'tool')
  const qs = q.args.questions as { question: string; multiSelect: boolean }[]
  assert.equal(qs[0].multiSelect, true)
  const a = items.find((i) => i.k === 'result' && i.id === q.id)
  assert.ok(a?.k === 'result' && a.text.startsWith('"Which language would you like to rewrite calc.py in?"="Go"'))
  const tasks = new TaskList().add(items).tasks()
  assert.deepEqual(
    tasks?.map((t) => t.status),
    ['completed', 'completed', 'completed', 'completed'],
    'update_steps: done is completed, the last list wins'
  )
  assert.equal(tasks?.[0].content, 'Add sub function to calc.py')
})

test('agy transcript: an interrupted turn leaves its calls without results', () => {
  const rows = [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\na\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', tool_calls: [{ name: 'run_command', args: { CommandLine: 'sleep 9' } }] },
    { step_index: 2, type: 'USER_INPUT', content: '<USER_REQUEST>\nb\n</USER_REQUEST>' },
    { step_index: 3, type: 'PLANNER_RESPONSE', source: 'MODEL', tool_calls: [{ name: 'read_file', args: { Path: '/x' } }] },
    { step_index: 4, type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'Created At: x\nCompleted At: y\nok' }
  ].map((r) => JSON.stringify(r))
  const res = parseLines(rows, agyParser()).filter((i) => i.k === 'result')
  assert.deepEqual(res.map((r) => r.id), ['s3:0'])
})

test('agy transcript: the last answer from the end of the file', LINUX_ONLY, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'larp-agy-last-'))
  const path = join(dir, 't.jsonl')
  writeFileSync(path, `${fixture.join('\n')}\n`)
  const last = await agyLastReply(path)
  assert.equal(last?.text, 'resumed')
  assert.equal((await agyLastReply(path, 3))?.text, 'res')
  assert.equal(await agyLastReply(null), null)
  rmSync(dir, { recursive: true })
  assert.equal(agyTranscriptPath('/d', 'c1'), '/d/brain/c1/.system_generated/logs/transcript_full.jsonl')
})

test('agy screen: permission, edit, question, multi-select and trust prompts', () => {
  const cmd = readAgyScreen(screen('permission-command')).prompt!
  assert.equal(cmd.title, 'Command')
  assert.equal(cmd.question, 'Run this command?')
  assert.deepEqual(cmd.body, ['Requesting permission for:', '   git log --oneline -3'])
  assert.deepEqual(cmd.choices.map((c) => c.n), ['1', '2', '3', '4'])
  assert.equal(cmd.choices[3].label, 'No, cancel')
  const edit = readAgyScreen(screen('permission-edit')).prompt!
  assert.equal(edit.title, 'Pending edit')
  assert.equal(edit.question, 'Accept this file edit?')
  const q = readAgyScreen(screen('question')).prompt!
  assert.equal(q.question, 'Which language would you like to rewrite calc.py in?')
  assert.equal(q.multi, true)
  assert.deepEqual(q.choices.map((c) => [c.label, c.checked, c.other, c.submit]), [
    ['Rust', false, false, false],
    ['Go', false, false, false],
    ['Zig', false, false, false],
    ['Write-in...', null, true, false],
    ['Submit', null, false, true]
  ])
  const ticked = readAgyScreen(screen('question-multi-ticked')).prompt!
  assert.equal(ticked.cursor, 1)
  assert.equal(ticked.choices[1].checked, true)
  const trust = readAgyScreen(screen('trust')).prompt!
  assert.equal(trust.question, 'Do you trust the contents of this project?')
  assert.deepEqual(trust.choices.map((c) => c.label), ['Yes, I trust this folder', 'No, exit'])
  assert.equal(readAgyScreen(screen('idle-auto')).prompt, null)
  const busy = readAgyScreen(screen('working'))
  assert.equal(busy.prompt, null, 'the slash command menu is no prompt')
  assert.equal(busy.working, 'Working')
  assert.equal(busy.mode, 'auto')
  assert.equal(busy.effort, 'high')
})

test('agy screen: keys are arrows and Enter; Space ticks, Enter sends the ticked ones', () => {
  const cmd = readAgyScreen(screen('permission-command')).prompt!
  assert.deepEqual(agyKeysFor(cmd, cmd.choices[0]), ['\r'])
  assert.deepEqual(agyKeysFor(cmd, cmd.choices[3]), ['\x1b[B', '\x1b[B', '\x1b[B', '\r'])
  const q = readAgyScreen(screen('question-multi-ticked')).prompt!
  assert.deepEqual(agyKeysFor(q, q.choices[0]), ['\x1b[A', ' '])
  assert.deepEqual(agyKeysFor(q, q.choices[4]), ['\r'])
  assert.deepEqual(agyKeysFor(q, q.choices[3], 'Elm'), ['\x1b[B', '\x1b[B', '\r', 'Elm', '\r'])
})

test('agy status: from status line, OSC 9, the screen and running subagents', () => {
  const sig = { state: null, pending: false, osc: null, prompt: false, children: 0, started: true }
  assert.equal(agyStatus({ ...sig, state: 'working' }, 'waiting'), 'working')
  assert.equal(agyStatus({ ...sig, state: 'tool_use' }, 'waiting'), 'working')
  assert.equal(agyStatus({ ...sig, state: 'tool_use', pending: true }, 'working'), 'attention')
  assert.equal(agyStatus({ ...sig, state: 'tool_use', osc: 'attention' }, 'working'), 'attention', 'a question sets no pending flag')
  assert.equal(agyStatus({ ...sig, state: 'idle', prompt: true }, 'working'), 'attention', 'the trust screen')
  assert.equal(agyStatus({ ...sig, state: 'idle' }, 'working'), 'waiting')
  assert.equal(agyStatus({ ...sig, state: 'idle', started: false }, 'new'), null, 'idle before the first prompt is no turn')
  assert.equal(agyStatus({ ...sig, osc: 'ready', state: 'reviewing' }, 'working'), 'waiting')
  assert.equal(agyStatus({ ...sig, state: 'reviewing' }, 'waiting'), null)
  assert.equal(agyStatus({ ...sig, state: 'idle', children: 1 }, 'working'), 'working', 'a subagent still runs')
  assert.equal(agyStatus({ ...sig, state: 'initializing' }, 'waiting'), null)
  assert.equal(agyOsc('Antigravity CLI needs tool confirmation'), 'attention')
  assert.equal(agyOsc('Antigravity CLI is ready for input'), 'ready')
  assert.equal(agyOsc('something else'), null)
})

test('agy hooks: the conversation id, subagents until the tree is idle, the live step list', () => {
  const p = (x: object): string => JSON.stringify({ conversationId: 'root', rootConversationId: 'root', ...x })
  assert.deepEqual(agyHook(p({ hookEventName: 'SessionStart' })), { agentId: 'root' })
  assert.deepEqual(agyHook(p({ hookEventName: 'SessionStart', conversationId: 'kid' })), { child: 'kid' })
  assert.deepEqual(agyHook(p({ hookEventName: 'Stop', conversationId: 'kid', fullyIdle: false })), { idle: false })
  assert.deepEqual(agyHook(p({ hookEventName: 'Stop', fullyIdle: true })), { idle: true })
  const steps = agyHook(p({ hookEventName: 'PreToolUse', toolCall: { id: 'c1', name: 'update_steps', args: { steps: [{ title: 'A', status: 'in_progress' }] } } }))
  assert.equal(steps.items?.[0].k === 'tool' && steps.items[0].tool, 'update_steps')
  assert.deepEqual(new TaskList().add(steps.items!).tasks(), [{ content: 'A', status: 'in_progress' }])
  assert.deepEqual(agyHook(p({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: {} } })), {})
  assert.deepEqual(agyHook('not json'), {})
})

test('agy status line: only the listed fields are kept, never the email', () => {
  const raw = {
    email: 'someone@example.com',
    agent_state: 'working',
    tool_confirmation_pending: true,
    cycle_mode: 'auto',
    conversation_id: 'c1',
    model: { id: 'Gemini 4 Neon (High)', effort: 'high', owner: 'someone@example.com' },
    context_window: { context_window_size: 1048576, used_percentage: 2.5, current_usage: { input_tokens: 9 } },
    workspace: { current_dir: '/repo', project_dir: '/repo' },
    quota: { 'gemini-5h': { remaining_fraction: 0.9, reset_time: '2026-12-08T23:00:00Z', user: 'someone@example.com' } },
    subagents: [{ id: 'k' }],
    account: { email: 'someone@example.com' }
  }
  const line = pickLine(raw)
  assert.doesNotMatch(JSON.stringify(line), /@/)
  assert.equal(line.agent_state, 'working')
  assert.equal(line.tool_confirmation_pending, true)
  assert.equal(line.subagents, 1)
  assert.deepEqual(line.quota, { 'gemini-5h': { remaining_fraction: 0.9, reset_time: '2026-12-08T23:00:00Z' } })
  assert.equal(footer(line), 'auto · Gemini 4 Neon (High) · high')
  assert.deepEqual(pickLine(null).model, null)
})

test('agy models: slug and name per line', () => {
  assert.deepEqual(parseModels('Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n'), [
    { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
    { id: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)' }
  ])
})

// ---- The daemon with a fake agy. It writes its arguments to <log>/<session>.args and, for each line typed into
// it, an OSC 9 notification with that text, as agy does with "notifications": true.
process.env.FAKE_LOG = join(tmp, 'log')
mkdirSync(process.env.FAKE_LOG, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const fake = join(tmp, 'agy')
writeFileSync(
  fake,
  `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_LOG/$LARP_SESSION.args"\nstty -echo 2>/dev/null\nwhile read -r l; do printf '\\033]9;%s\\007' "$l"; done\n`
)
chmodSync(fake, 0o755)
const claude = join(tmp, 'claude')
writeFileSync(claude, `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_LOG/$LARP_SESSION.args"\nexec cat > /dev/null\n`)
chmodSync(claude, 0o755)
const data = join(tmp, 'agy-data')
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const MCP = { command: '/bin/true', args: ['mcp'], env: { LARP_SOCKET: '/x.sock' } }
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude,
  agy: fake,
  agyData: data,
  mcp: MCP,
  remoteControl: false,
  args: [],
  autoCompactWindow: null,
  model: 'opus',
  effort: 'medium',
  accounts: async () => [account],
  git: { branch: async () => null, pr: async () => null },
  noteDelays: [30, 150, 400],
  settleMs: 0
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
const argsOf = (id: string): string[] => {
  const f = join(process.env.FAKE_LOG!, `${id}.args`)
  return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n') : []
}
const line = (id: string, l: object) => writeFileSync(join(STATE, `${id}.line.json`), JSON.stringify(l))
const hook = (id: string, h: object) => writeFileSync(join(STATE, `${id}.hooks.jsonl`), `${JSON.stringify(h)}\n`, { flag: 'a' })

async function daemon(): Promise<InstanceType<typeof Sessions>> {
  const d = new Sessions(opts(), () => {})
  running.push(d)
  await d.load()
  return d
}

let first: Session
test('daemon: an agy session gets its settings, its own --add-dir folder with hooks and the MCP server, and the prompt', LINUX_ONLY, async () => {
  const d = await daemon()
  const s = await d.start({ dir: repo, agent: 'agy', prompt: 'say hi', model: 'gemini-4-neon-low' })
  first = s
  assert.equal(s.agent, 'agy')
  assert.equal(s.agentId, null)
  assert.equal(s.account, null, 'agy runs on its own login')
  await until('agy started', () => argsOf(s.id).length > 0)
  const args = argsOf(s.id)
  const at = (flag: string): string => args[args.indexOf(flag) + 1]
  assert.equal(at('--model'), 'gemini-4-neon-low')
  assert.equal(at('-i'), 'say hi')
  assert.ok(!args.includes('--effort'), 'no default effort for agy')
  const settings = JSON.parse(readFileSync(at('--settings'), 'utf8'))
  assert.equal(settings.notifications, true)
  assert.deepEqual(settings.trustedWorkspaces, [repo, at('--add-dir')])
  assert.match(settings.statusLine.command, /agy-line\.mts' '.*\.line\.json'$/)
  const agents = join(at('--add-dir'), '.agents')
  assert.deepEqual(JSON.parse(readFileSync(join(agents, 'mcp_config.json'), 'utf8')), {
    mcpServers: { larp: { ...MCP, env: { ...MCP.env, LARP_SESSION: s.id } } }
  })
  const hooks = JSON.parse(readFileSync(join(agents, 'hooks.json'), 'utf8')).larp
  assert.deepEqual(Object.keys(hooks), ['SessionStart', 'Stop', 'PreToolUse'])
  assert.match(hooks.Stop[0].command, /\.hooks\.jsonl'$/)
})

test('daemon: the conversation id, status and model come from the status line, the transcript once there is one', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  line(s.id, { agent_state: 'working', conversation_id: 'conv-1', model: { id: 'Gemini 4 Neon (Low)', effort: 'low' }, context_window: { context_window_size: 1000000, used_percentage: 2 } })
  await until('working', () => s.status === 'working' && s.agentId === 'conv-1')
  assert.deepEqual(s.live, { model: 'Gemini 4 Neon (Low)', modelName: 'Gemini 4 Neon (Low)', effort: 'low', context: 20000, window: 1000000 })
  const path = agyTranscriptPath(data, 'conv-1')
  assert.equal(d.cli(s).transcriptPath(s), path)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${fixture.join('\n')}\n`)
  await until('task list from the transcript', () => s.tasks?.length === 4)
  line(s.id, { agent_state: 'idle', conversation_id: 'conv-1' })
  await until('waiting', () => s.status === 'waiting')
  assert.equal(s.last?.text, 'resumed')
})

test('daemon: OSC 9 from the pty and subagents from the hooks', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  d.say(s, 'Antigravity CLI needs tool confirmation')
  await until('attention from OSC 9', () => s.status === 'attention')
  line(s.id, { agent_state: 'working', conversation_id: 'conv-1' })
  await until('working once agy moves on', () => s.status === 'working')
  hook(s.id, { hookEventName: 'SessionStart', conversationId: 'kid', rootConversationId: 'conv-1' })
  await until('a subagent', () => s.agents === 1)
  line(s.id, { agent_state: 'idle', conversation_id: 'conv-1' })
  hook(s.id, { hookEventName: 'Stop', conversationId: 'conv-1', rootConversationId: 'conv-1', fullyIdle: false })
  await sleep(300)
  assert.equal(s.status, 'working', 'idle lead, subagent at work')
  hook(s.id, { hookEventName: 'Stop', conversationId: 'kid', rootConversationId: 'conv-1', fullyIdle: true })
  await until('the tree is idle', () => s.agents === 0 && s.status === 'waiting')
})

test('daemon: a helper of an agy lead runs agy; a claude session keeps its account', LINUX_ONLY, async () => {
  const d = running[0]
  const h = await d.start({ dir: repo, prompt: 'help', parent: first.id })
  assert.equal(agentOf(h), 'agy')
  const c = await d.start({ dir: repo, prompt: 'claude one' })
  assert.equal(agentOf(c), 'claude')
  // A board or ticket tab has no session.
  assert.equal(agentOf(undefined), 'claude')
  assert.equal(agentOf(null), 'claude')
  assert.equal(c.agent, undefined, 'claude sessions are stored as before')
  assert.equal(c.account, 'only')
  await until('claude started', () => argsOf(c.id).length > 0)
  assert.ok(argsOf(c.id).includes('--session-id'))
  d.reconcile([account])
  assert.equal(d.find(first.id)!.account, null, 'reconcile leaves agy sessions alone')
})

test('daemon: a claude lead starts an agy helper; its turn end becomes a note, also when its answer cannot be read', LINUX_ONLY, async () => {
  const d = running[0]
  const lead = await d.start({ dir: repo, prompt: 'lead' })
  assert.equal(agentOf(lead), 'claude')
  const h = await d.start({ dir: repo, prompt: 'ping', parent: lead.id, agent: 'agy' })
  assert.equal(h.agent, 'agy')
  // The lead never reaches its prompt here, so notes stay queued where the test can read them.
  const note = (): string | undefined => (d as unknown as { notes: Map<string, Map<string, string>> }).notes.get(lead.id)?.get(h.id)
  line(h.id, { agent_state: 'working', conversation_id: 'conv-h' })
  await until('helper working', () => h.status === 'working')
  const path = agyTranscriptPath(data, 'conv-h')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-08T10:00:00Z', content: 'pong' })}\n`)
  line(h.id, { agent_state: 'idle', conversation_id: 'conv-h' })
  await until('note with the answer', () => !!note()?.includes('> pong'))
})

test('daemon: an agy helper whose transcript cannot be read still tells its lead its turn ended', LINUX_ONLY, async () => {
  const d = running[0]
  const lead = await d.start({ dir: repo, prompt: 'lead' })
  const h = await d.start({ dir: repo, prompt: 'ping', parent: lead.id, agent: 'agy' })
  const note = (): string | undefined => (d as unknown as { notes: Map<string, Map<string, string>> }).notes.get(lead.id)?.get(h.id)
  line(h.id, { agent_state: 'working', conversation_id: 'conv-unread' })
  await until('helper working', () => h.status === 'working')
  line(h.id, { agent_state: 'idle', conversation_id: 'conv-unread' })
  await until('note without an answer', () => !!note()?.includes('could not be read'), 3000)
})

test('daemon: after a restart agy resumes its conversation; one without a conversation starts again', LINUX_ONLY, async () => {
  const old = running[0]
  const blank = await old.start({ dir: repo, agent: 'agy' })
  await until('blank started', () => argsOf(blank.id).length > 0)
  old.stopAll()
  await sleep(200)
  rmSync(join(process.env.FAKE_LOG!, `${first.id}.args`))
  rmSync(join(process.env.FAKE_LOG!, `${blank.id}.args`))
  const d = await daemon()
  await until('resumed', () => argsOf(first.id).length > 0 && argsOf(blank.id).length > 0)
  const args = argsOf(first.id)
  assert.equal(args[args.indexOf('--conversation') + 1], 'conv-1')
  assert.ok(args.includes('--add-dir'))
  // agy resumes on its global default model; the one this session last ran goes in its own settings.
  assert.equal(JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).model, 'Gemini 4 Neon (Low)')
  assert.ok(!argsOf(blank.id).includes('--model'))
  assert.ok(!argsOf(blank.id).includes('--conversation'), 'nothing to resume: a new start')
  assert.equal(d.find(first.id)!.status, 'waiting')
  await d.remove(d.find(first.id)!)
  assert.equal(existsSync(join(STATE, 'agy', first.id)), false, 'its folder goes with it')
  assert.equal(existsSync(join(STATE, `${first.id}.line.json`)), false)
})
