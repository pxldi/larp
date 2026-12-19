// Antigravity CLI (agy) sessions: its transcript as chat items, its hooks, model and mode names, and the daemon with a
// fake agy over ACP (fake-agy.mts): start, prompts and their cards, model and mode, resume, status, helpers, removal.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import { agentOf } from '../shared/agent-kind.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { TaskList } from '../shared/tasks.mts'
import { parseModels } from '../daemon/agent-info.mts'
import { agyModelOf, agyModeOf, agyPermission, readsInside } from '../daemon/agy-acp.mts'
import { agyHook, agyReadable, briefPaths } from '../daemon/agy-cli.mts'
import { agyLastReply, agyParser, agyTranscriptPath, userText } from '../daemon/agy-transcript.mts'
import { parseLines } from '../daemon/transcript.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

// agy has no Windows build to fake yet, and its fake here runs through its #! line.
const LINUX_ONLY = { skip: process.platform === 'win32' && 'agy is Linux-only for now' }

const FIX = join(import.meta.dirname, 'fixtures/agy')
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

test('agy names: models as slugs or as the terminal showed them, modes by label and by helper mode', () => {
  const known = ['gemini-4-neon', 'claude-sonnet-5-5', 'gemini-pro-orchestrator']
  assert.deepEqual(agyModelOf('claude-sonnet-5-5-low', known), { model: 'claude-sonnet-5-5', effort: 'low' })
  assert.deepEqual(agyModelOf('Claude Sonnet 5.5 (Low)', known), { model: 'claude-sonnet-5-5', effort: 'low' })
  assert.deepEqual(agyModelOf('gemini-pro-orchestrator', known), { model: 'gemini-pro-orchestrator', effort: null })
  assert.equal(agyModelOf('gemini-9-low', known), null)
  assert.deepEqual(['manual', 'accept edits', 'acceptEdits', 'auto', 'plan', 'dontAsk', null].map(agyModeOf), ['default', 'accept-edits', 'accept-edits', 'auto', 'plan', null, null])
})

test('agy permissions: the card, and reads inside the readable folders', () => {
  const p = agyPermission('p1', { name: 'run_command', args: { CommandLine: 'git log', toolSummary: 'Git log' } }, true)
  assert.equal(p.title, 'Bash command')
  assert.equal(p.from, 'a subagent')
  assert.equal(p.call?.command, 'git log')
  const read = (path: string): object => ({ name: 'read_file', kind: 'read', locations: [{ path }] })
  assert.equal(readsInside(read('/repo/.env') as never, ['/repo']), true)
  assert.equal(readsInside(read('/repo/../etc/passwd') as never, ['/repo']), false)
  assert.equal(readsInside(read('/repo-2/a') as never, ['/repo']), false)
  assert.equal(readsInside({ ...read('/repo/a'), name: 'run_command' } as never, ['/repo']), false)
  assert.equal(readsInside({ name: 'read_file', kind: 'read' }, ['/repo']), false)
})

test('agy reads: its folder, the main checkout, role folders and existing paths of the brief; never / or home', LINUX_ONLY, () => {
  assert.deepEqual(briefPaths('Read /srv/repo/docs/plan.md, then ~/notes/ and `/opt/x`.', '/home/demo'), [
    '/srv/repo/docs/plan.md',
    '/home/demo/notes',
    '/opt/x'
  ])
  const ok = new Set(['/srv/repo/docs/plan.md', '/home/demo/notes', '/home/demo', '/home', '/'])
  assert.deepEqual(
    agyReadable(
      { dir: '/home/demo/repo-wt', main: '/home/demo/repo', addDirs: ['/home/demo/crew'], brief: ['/srv/repo/docs/plan.md', '/home/demo/notes', '/missing', '/home/demo', '/home', '/'] },
      '/home/demo',
      (p) => ok.has(String(p))
    ),
    ['/home/demo/repo-wt', '/home/demo/repo', '/home/demo/crew', '/srv/repo/docs/plan.md', '/home/demo/notes']
  )
  assert.deepEqual(agyReadable({ dir: '/home/demo/repo', main: '/home/demo/repo', addDirs: [], brief: [] }, '/home/demo'), ['/home/demo/repo'])
})

test('agy hooks: the conversation id, subagents until the tree is idle, the live step list', () => {
  const p = (x: object): string => JSON.stringify({ conversationId: 'root', rootConversationId: 'root', ...x })
  assert.deepEqual(agyHook(p({ hookEventName: 'SessionStart' })), { agentId: 'root' })
  assert.deepEqual(agyHook(p({ hookEventName: 'SessionStart', conversationId: 'kid' })), { child: 'kid' })
  assert.deepEqual(agyHook(p({ hookEventName: 'Stop', conversationId: 'kid', fullyIdle: false })), { idle: false })
  assert.deepEqual(agyHook(p({ hookEventName: 'Stop', fullyIdle: true, cwd: '/wt' })), { idle: true, cwd: '/wt' })
  assert.deepEqual(agyHook(p({ hookEventName: 'Stop', fullyIdle: true })), { idle: true })
  const steps = agyHook(p({ hookEventName: 'PreToolUse', toolCall: { id: 'c1', name: 'update_steps', args: { steps: [{ title: 'A', status: 'in_progress' }] } } }))
  assert.equal(steps.items?.[0].k === 'tool' && steps.items[0].tool, 'update_steps')
  assert.deepEqual(new TaskList().add(steps.items!).tasks(), [{ content: 'A', status: 'in_progress' }])
  assert.deepEqual(agyHook(p({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: {} } })), {})
  assert.deepEqual(agyHook('not json'), {})
})

test('agy models: slug and name per line', () => {
  assert.deepEqual(parseModels('Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n'), [
    { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
    { id: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)' }
  ])
})

// ---- The daemon with the fake agy.
process.env.FAKE_LOG = join(tmp, 'log')
mkdirSync(process.env.FAKE_LOG, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const fake = join(import.meta.dirname, 'fake-agy.mts')
const claude = fakeCli(tmp, { argv: '$FAKE_LOG/$LARP_SESSION.args' })
const data = join(tmp, 'agy-data')
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const MCP = { command: '/bin/true', args: ['mcp'], env: { LARP_SOCKET: '/x.sock' } }
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude: claude.command,
  useCustomClaudeExecutable: true,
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
type Msg = { id?: number; method?: string; params: Record<string, any>; result?: any }
const sent = (id: string, method?: string): Msg[] => {
  const f = join(process.env.FAKE_LOG!, `${id}.in`)
  const all = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Msg) : []
  return method ? all.filter((m) => m.method === method) : all
}
const texts = (id: string): string[] => sent(id, 'session/prompt').map((m) => m.params.prompt.findLast((b: { type: string }) => b.type === 'text')?.text ?? '')
const event = (id: string, e: object) => writeFileSync(join(process.env.FAKE_LOG!, `${id}.events`), `${JSON.stringify(e)}\n`, { flag: 'a' })
const end = (id: string, usage: object | undefined = {}) => event(id, { end: { usage } })
const reply = (conv: string, at: string, content: string): void => {
  const path = agyTranscriptPath(data, conv)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: at, content })}\n`, { flag: 'a' })
}
const hook = (id: string, h: object) => writeFileSync(join(STATE, `${id}.hooks.jsonl`), `${JSON.stringify(h)}\n`, { flag: 'a' })

async function daemon(): Promise<InstanceType<typeof Sessions>> {
  const d = new Sessions(opts(), () => {})
  running.push(d)
  await d.load()
  return d
}

let first: Session
test('daemon: an agy session gets its --add-dir folder with hooks, the MCP server, its model and the prompt', LINUX_ONLY, async () => {
  const d = await daemon()
  const s = await d.start({ dir: repo, agent: 'agy', prompt: 'say hi', model: 'claude-sonnet-5-5-low' })
  first = s
  assert.equal(s.agent, 'agy')
  assert.equal(s.account, null, 'agy runs on its own login')
  await until('the prompt went in', () => texts(s.id).length === 1)
  assert.deepEqual(texts(s.id), ['say hi'])
  const args = argsOf(s.id)
  assert.equal(args[0], 'acp')
  const addDir = args[args.indexOf('--add-dir') + 1]
  const hooks = JSON.parse(readFileSync(join(addDir, '.agents', 'hooks.json'), 'utf8')).larp
  assert.deepEqual(Object.keys(hooks), ['SessionStart', 'Stop', 'PreToolUse'])
  assert.match(hooks.Stop[0].command, /\.hooks\.jsonl'$/)
  const start = sent(s.id, 'session/new')[0].params
  assert.equal(start.cwd, repo)
  assert.deepEqual(start.mcpServers, [{ name: 'larp', command: MCP.command, args: MCP.args, env: [{ name: 'LARP_SOCKET', value: '/x.sock' }, { name: 'LARP_SESSION', value: s.id }] }])
  assert.equal(s.agentId, `conv-${s.id}`)
  assert.equal(s.live?.model, 'claude-sonnet-5-5-low')
  assert.equal(s.claudeMode, 'manual')
  await until('working', () => s.status === 'working')
})

test('daemon: context from the usage update, tasks and the last answer from the transcript, the end of the turn', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  event(s.id, { update: { sessionUpdate: 'usage_update', used: 20100, size: 1000000 } })
  await until('context', () => s.live?.context === 20000 && s.live.window === 1000000)
  const path = agyTranscriptPath(data, s.agentId!)
  assert.equal(d.cli(s).transcriptPath(s), path)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${fixture.join('\n')}\n`)
  await until('task list from the transcript', () => s.tasks?.length === 4)
  end(s.id)
  await until('waiting', () => s.status === 'waiting')
  assert.equal(s.last?.text, 'resumed')
})

test('daemon: a permission is a card; allowed for the session it does not come again, refused with words they go in next', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  const call = (c: string): object => ({ toolCallId: 'c1', name: 'run_command', args: { CommandLine: c } })
  const outcomes = (): string[] => sent(s.id).filter((m) => m.result?.outcome).map((m) => m.result.outcome.optionId ?? 'cancelled')
  await d.sendMessage(s, 'clean up')
  event(s.id, { ask: call('rm -rf build') })
  await until('asks', () => s.status === 'attention' && !!s.claudePrompt)
  assert.equal(s.ask?.kind, 'permission')
  assert.equal(s.claudePrompt!.call?.command, 'rm -rf build')
  assert.equal(d.answerClaudePrompt(s, 'other', { kind: 'pick', index: 0 }), false)
  assert.equal(d.answerClaudePrompt(s, s.claudePrompt!.id, { kind: 'pick', index: 1 }), true)
  await until('allowed', () => outcomes().length === 1)
  await until('the card is gone', () => !s.claudePrompt && !s.ask && s.status === 'working')
  event(s.id, { ask: call('rm -rf build') })
  await until('allowed without a card', () => outcomes().length === 2)
  event(s.id, { ask: { toolCallId: 'c3', name: 'read_file', kind: 'read', locations: [{ path: join(repo, '.env') }] } })
  await until('reads in its folder need no card', () => outcomes().length === 3)
  event(s.id, { ask: call('rm -rf dist') })
  await until('asks again', () => !!s.claudePrompt)
  d.answerClaudePrompt(s, s.claudePrompt!.id, { kind: 'pick', index: 3, text: 'keep dist' })
  await until('refused', () => outcomes().length === 4)
  assert.deepEqual(outcomes(), ['allow', 'allow', 'allow', 'reject'])
  await until('the words went in', () => texts(s.id).at(-1) === 'keep dist')
  end(s.id)
  await until('waiting', () => s.status === 'waiting')
})

test('daemon: a question ends the turn and waits as a card; the answer is the next prompt', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  await d.sendMessage(s, 'which one?')
  event(s.id, {
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: 'q1',
      name: 'ask_question',
      args: { questions: [{ question: 'Tea or coffee?', options: ['Tea', 'Coffee'], is_multi_select: false }] }
    }
  })
  end(s.id)
  await until('asks', () => s.claudePrompt?.kind === 'question')
  assert.equal(s.status, 'attention')
  assert.deepEqual(s.claudePrompt!.choices.slice(0, 2).map((c) => c.label), ['Tea', 'Coffee'])
  d.answerClaudePrompt(s, s.claudePrompt!.id, { kind: 'pick', index: 1 })
  await until('answered', () => texts(s.id).at(-1) === 'Coffee')
  end(s.id)
  await until('waiting', () => s.status === 'waiting' && !s.claudePrompt)
})

test('daemon: model, effort and mode switch in place; a used-up quota shows as a notice until the next message', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  await d.setClaudeModel(s, 'gemini-4-neon-medium', null)
  assert.equal(s.live?.model, 'gemini-4-neon-medium')
  await d.setClaudeModel(s, null, 'low')
  assert.equal(s.live?.model, 'gemini-4-neon-low')
  await assert.rejects(async () => d.setClaudeModel(s, 'nope', null), /no model/)
  await d.setClaudeMode(s, 'plan')
  assert.equal(s.claudeMode, 'plan')
  await assert.rejects(async () => d.setClaudeMode(s, 'bypass permissions'))
  await d.sendMessage(s, 'go on')
  event(s.id, { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Quota reached.' } } })
  event(s.id, { end: {} })
  await until('notice', () => s.notice === 'Quota reached.' && s.status === 'waiting')
  await d.sendMessage(s, 'again')
  assert.equal(s.notice, null)
  await until('working again', () => s.status === 'working')
  assert.equal(d.interrupt(s), true)
  await until('stopped', () => s.status === 'waiting')
  assert.equal(sent(s.id, 'session/cancel').length, 1)
})

test('daemon: subagents from the hooks', LINUX_ONLY, async () => {
  const d = running[0]
  const s = d.find(first.id)!
  await d.sendMessage(s, 'use a subagent')
  const root = s.agentId
  hook(s.id, { hookEventName: 'SessionStart', conversationId: 'kid', rootConversationId: root })
  await until('a subagent', () => s.agents === 1)
  assert.equal(s.status, 'working')
  hook(s.id, { hookEventName: 'Stop', conversationId: 'kid', rootConversationId: root, fullyIdle: true })
  await until('the tree is idle', () => s.agents === 0)
  end(s.id)
  await until('waiting', () => s.status === 'waiting')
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
  await until('helper started', () => sent(h.id, 'session/new').length === 1)
  assert.ok(sent(h.id, 'session/new')[0].params._meta.antigravity.systemPrompt.append, 'the helper rules')
  await until('its mode', () => h.claudeMode === 'auto')
})

test('daemon: each turn end of an agy helper becomes a note to its lead, also when its answer cannot be read', LINUX_ONLY, async () => {
  const d = running[0]
  const lead = await d.start({ dir: repo, prompt: 'lead' })
  const h = await d.start({ dir: repo, prompt: 'ping', parent: lead.id, agent: 'agy' })
  // The lead never reaches its prompt here, so notes stay queued where the test can read them.
  const note = (id = h.id): string | undefined => (d as unknown as { notes: Map<string, Map<string, string>> }).notes.get(lead.id)?.get(id)
  await until('helper working', () => h.status === 'working' && texts(h.id).length === 1)
  reply(h.agentId!, '2026-12-08T10:00:00Z', 'Building, I will continue once it is done.')
  end(h.id)
  await until('the interim report', () => !!note()?.includes('once it is done'))
  await d.sendMessage(h, 'go on')
  await until('working again', () => h.status === 'working')
  reply(h.agentId!, '2026-12-08T10:20:00Z', 'PR opened.')
  end(h.id)
  await until('the final report', () => !!note()?.includes('PR opened'))

  const blind = await d.start({ dir: repo, prompt: 'ping', parent: lead.id, agent: 'agy' })
  await until('working', () => texts(blind.id).length === 1)
  end(blind.id)
  await until('note without an answer', () => !!note(blind.id)?.includes('could not be read'), 3000)
})

test('daemon: after a restart agy resumes its conversation on its model; one without a transcript starts again', LINUX_ONLY, async () => {
  const old = running[0]
  const blank = await old.start({ dir: repo, agent: 'agy' })
  await until('blank started', () => !!blank.agentId)
  old.stopAll()
  await sleep(200)
  for (const id of [first.id, blank.id]) rmSync(join(process.env.FAKE_LOG!, `${id}.in`))
  const d = await daemon()
  const s = d.find(first.id)!
  await until('resumed', () => sent(first.id, 'session/set_config_option').length >= 1 && sent(blank.id, 'session/new').length === 1)
  assert.equal(sent(first.id, 'session/resume')[0].params.sessionId, `conv-${first.id}`)
  // agy resumes on its global default model and mode.
  await until('its model and mode', () => s.live?.model === 'gemini-4-neon-low' && s.claudeMode === 'plan')
  assert.deepEqual(sent(first.id, 'session/set_config_option').map((m) => m.params.value), ['low', 'plan'])
  assert.deepEqual(texts(first.id), [], 'nothing is said again')
  assert.equal(s.status, 'waiting')
  await d.remove(s)
  assert.equal(existsSync(join(STATE, 'agy', first.id)), false, 'its folder goes with it')
})
