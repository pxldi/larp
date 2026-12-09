// show_in_panel: its arguments checked, the call found in both CLIs' transcripts, the card a call makes, the
// checks against the disk.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { chatRows } from '../shared/chat.mts'
import { mentionedPaths } from '../shared/files.mts'
import { findTask, isPanelCall, panelArgs, panelCallArgs, panelCard, type PanelShow } from '../shared/panel.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { checkTarget, expand } from '../daemon/panel.mts'
import { agyParser } from '../daemon/agy-transcript.mts'

after(() => rmSync(tmp, { recursive: true, force: true }))
const at = '2026-01-01T10:00:00Z'
const err = (a: Record<string, unknown>): string => {
  try {
    panelArgs(a)
  } catch (e) {
    return (e as Error).message
  }
  return 'accepted'
}

test('arguments: each kind with its fields, tidied', () => {
  assert.deepEqual(panelArgs({ kind: 'file', path: ' src/a.ts ', line: 12, end_line: '30', title: 'Parser', note: 'The bug\n  is here' }), {
    target: { kind: 'file', path: 'src/a.ts', line: 12, end: 30 },
    title: 'Parser',
    note: 'The bug is here'
  })
  assert.deepEqual(panelArgs({ kind: 'file', path: 'a.ts', line: 4, end_line: 4 }).target, { kind: 'file', path: 'a.ts', line: 4, end: null })
  assert.deepEqual(panelArgs({ kind: 'changes' }).target, { kind: 'changes', range: null, repo: null })
  assert.deepEqual(panelArgs({ kind: 'changes', range: ' main..HEAD ', repo: '~/src/other' }).target, { kind: 'changes', range: 'main..HEAD', repo: '~/src/other' })
  assert.deepEqual(panelArgs({ kind: 'url', url: 'https://example.com' }).target, { kind: 'url', url: 'https://example.com/' })
  assert.deepEqual(panelArgs({ kind: 'task', task: 'bo7kwmp1s' }).target, { kind: 'task', task: 'bo7kwmp1s' })
})

test('arguments: what is refused, in words the agent can act on', () => {
  assert.match(err({ kind: 'diff' }), /kind must be one of file, changes, url, task/)
  assert.match(err({ kind: 'file' }), /needs a path/)
  assert.match(err({ kind: 'file', path: 'a', end_line: 3 }), /end_line needs line/)
  assert.match(err({ kind: 'file', path: 'a', line: 9, end_line: 3 }), /comes before/)
  assert.match(err({ kind: 'file', path: 'a', line: 0 }), /whole number/)
  assert.match(err({ kind: 'file', path: 'a', line: 2.5 }), /whole number/)
  assert.match(err({ kind: 'url', url: 'javascript:alert(1)' }), /only http and https/)
  assert.match(err({ kind: 'url', url: 'file:///etc/passwd' }), /only http and https/)
  assert.match(err({ kind: 'url', url: 'not a url' }), /not an address/)
  assert.match(err({ kind: 'changes', range: '--output=/tmp/x' }), /not a revision/)
  assert.match(err({ kind: 'changes', range: 'a\nb' }), /not a revision/)
  assert.match(err({ kind: 'task', task: 'a b' }), /not a task id/)
  assert.match(err({ kind: 'url', url: 'https://example.com', title: 'x'.repeat(81) }), /title is longer than 80/)
  assert.match(err({ kind: 'url', url: 'https://example.com', note: 'x'.repeat(201) }), /note is longer than 200/)
  assert.match(err({ kind: 'file', path: 7 }), /path must be a string/)
})

const claude = (args: Record<string, unknown>, result?: { ok: boolean; text: string }) => ({ tool: 'mcp__wusel__show_in_panel', args, result })
/** agy logs every MCP call as call_mcp_tool; seen with the fields JSON-encoded once more and without. */
const agy = (args: Record<string, unknown>, encoded: boolean) => ({
  tool: 'call_mcp_tool',
  args: encoded
    ? { Arguments: JSON.stringify(args), ServerName: '"wusel"', ToolName: '"show_in_panel"' }
    : { Arguments: args, ServerName: 'wusel', ToolName: 'show_in_panel' }
})

test('the call is found in both CLIs and nowhere else', () => {
  const a = { kind: 'file', path: '/w/a.ts' }
  assert.deepEqual(panelCallArgs(claude(a)), a)
  assert.deepEqual(panelCallArgs(agy(a, true)), a)
  assert.deepEqual(panelCallArgs(agy(a, false)), a)
  assert.equal(panelCallArgs({ tool: 'mcp__other__show_in_panel', args: a }), null)
  assert.equal(panelCallArgs({ tool: 'call_mcp_tool', args: { Arguments: '{}', ServerName: 'other', ToolName: 'show_in_panel' } }), null)
  assert.equal(panelCallArgs({ tool: 'Read', args: { file_path: '/w/a.ts' } }), null)
})

test('a call maps to its card: icon kind, title, subtitle, note, and what a click opens', () => {
  const file = panelCard(claude({ kind: 'file', path: 'src/a.ts', line: 12, end_line: 30, note: 'Why it fails' }, { ok: true, text: JSON.stringify({ card: 'file', path: '/w/src/a.ts', lines: '12-30' }) }))
  assert.deepEqual(file, {
    kind: 'file',
    title: 'a.ts',
    subtitle: 'src/a.ts:12-30',
    detail: '/w/src/a.ts:12-30',
    note: 'Why it fails',
    target: { kind: 'file', path: '/w/src/a.ts', line: 12, end: 30 },
    own: true
  })
  // Running still: the card comes from the arguments alone.
  assert.equal(panelCard(claude({ kind: 'file', path: 'src/a.ts' }))?.target.kind, 'file')
  const changes = panelCard(claude({ kind: 'changes', range: 'abc..def', repo: '../lib' }, { ok: true, text: JSON.stringify({ card: 'changes', repo: '/w/lib', own: false }) }))
  assert.equal(changes?.title, 'Changes')
  assert.equal(changes?.subtitle, 'abc..def · lib')
  assert.equal(changes?.own, false)
  assert.deepEqual(changes?.target, { kind: 'changes', range: 'abc..def', repo: '/w/lib' })
  assert.equal(panelCard(claude({ kind: 'changes' }))?.subtitle, 'Working copy')
  assert.equal(panelCard(claude({ kind: 'changes' }))?.own, true)
  const url = panelCard(claude({ kind: 'url', url: 'https://example.com/docs?q=1' }))
  assert.equal(url?.title, 'example.com')
  assert.equal(url?.subtitle, 'example.com/docs?q=1')
  const task = panelCard(claude({ kind: 'task', task: 'b1', title: 'Dev server' }, { ok: true, text: JSON.stringify({ card: 'task', task: 'b1', name: 'npm run dev' }) }))
  assert.equal(task?.title, 'Dev server')
  assert.equal(task?.subtitle, 'npm run dev')
  assert.equal(panelCard(claude({ kind: 'task', task: 'b1' }))?.subtitle, 'b1')
  // A long absolute path keeps its end on the card and comes whole in the tooltip.
  const far = panelCard(claude({ kind: 'file', path: '/home/robin/notes/2026/plan.md', line: 3 }))
  assert.deepEqual([far?.subtitle, far?.detail], ['…/notes/2026/plan.md:3', '/home/robin/notes/2026/plan.md:3'])
  assert.equal(changes?.detail, 'abc..def · /w/lib')
  // agy: the same card from its call.
  assert.equal(panelCard({ ...agy({ kind: 'url', url: 'https://example.com' }, true), result: { ok: true, text: '{"card":"url"}' } })?.subtitle, 'example.com')
})

test('a refused call or bad arguments make no card', () => {
  assert.equal(panelCard(claude({ kind: 'file', path: 'nope.ts' }, { ok: false, text: 'no file nope.ts' })), null)
  assert.equal(panelCard(claude({ kind: 'url', url: 'ftp://x' })), null)
  assert.equal(panelCard({ tool: 'Bash', args: { command: 'ls' } }), null)
})

test('chat rows: the card is a row of its own, not folded into a run of calls', () => {
  const items: TranscriptItem[] = [
    { k: 'user', id: 'u1', at, text: 'look' },
    { k: 'tool', id: 't1', at, name: 'Bash', tool: 'Bash', summary: 'ls', args: { command: 'ls' } },
    { k: 'tool', id: 't2', at, name: 'wusel · show_in_panel', tool: 'mcp__wusel__show_in_panel', summary: '', args: { kind: 'url', url: 'https://example.com' } },
    { k: 'tool', id: 't3', at, name: 'Read', tool: 'Read', summary: '', args: { file_path: '/a' } },
    { k: 'tool', id: 't4', at, name: 'call_mcp_tool', tool: 'call_mcp_tool', summary: '', args: agy({ kind: 'task', task: 'b1' }, true).args }
  ]
  assert.deepEqual(
    chatRows(items).rows.map((r) => r.k),
    ['user', 'tools', 'panel', 'tools', 'panel']
  )
  assert.ok(isPanelCall(items[2] as { tool: string; args: Record<string, unknown> }))
})

test("the reader may open a card's file outside the session's folder: the chat mentions it, agy's call too", () => {
  assert.deepEqual(mentionedPaths({ k: 'tool', tool: 'mcp__wusel__show_in_panel', args: { kind: 'file', path: '/elsewhere/a.ts' } }), ['/elsewhere/a.ts'])
  assert.deepEqual(mentionedPaths({ k: 'tool', ...agy({ kind: 'file', path: '/elsewhere/b.ts' }, true) }), ['/elsewhere/b.ts'])
  assert.deepEqual(mentionedPaths({ k: 'tool', tool: 'Read', args: { file_path: '/x' } }), ['/x'])
})

test('tasks: a background command by its id, a subagent by its call or agent id, a helper by id or key', () => {
  const items: TranscriptItem[] = [
    { k: 'tool', id: 'toolu_1', at, name: 'Bash', tool: 'Bash', summary: 'npm run dev', args: { command: 'npm run dev', description: 'Start the dev server', run_in_background: true } },
    { k: 'result', id: 'toolu_1', at, ok: true, text: 'Command running in background with ID: b1x2. Output is being written to: /t/b1x2.output' },
    { k: 'tool', id: 'toolu_2', at, name: 'Agent', tool: 'Agent', summary: '', args: { description: 'Find the callers', prompt: '…' } },
    { k: 'agent', id: 'ag', at, agentId: 'a77', toolUseId: 'toolu_2', type: 'Explore', model: null, description: 'Find the callers', background: true, finished: false, tools: 3, last: null, startedAt: null, lastAt: null }
  ]
  assert.deepEqual(findTask('b1x2', items), { id: 'b1x2', name: 'Start the dev server' })
  assert.deepEqual(findTask('toolu_2', items), { id: 'toolu_2', name: 'Find the callers' })
  assert.deepEqual(findTask('a77', items), { id: 'a77', name: 'Find the callers' })
  assert.deepEqual(findTask('ACME-12', items, [{ id: 'h1', key: 'ACME-12', name: 'Fix the login' }]), { id: 'h1', name: 'Fix the login' })
  assert.equal(findTask('toolu_1', items), null, 'a call id that never went to the background is no task')
  assert.equal(findTask('zzz', items), null)
})

test('agy: its logged MCP call and result, in the shapes seen in a real agy transcript, make the card; a denied call none', () => {
  const parse = agyParser()
  const call = (step: number, args: Record<string, unknown>) =>
    JSON.stringify({
      step_index: step,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: at,
      tool_calls: [{ name: 'call_mcp_tool', args: { Arguments: JSON.stringify(args), ServerName: '"wusel"', ToolName: '"show_in_panel"' } }]
    })
  const done = (step: number, text: string) =>
    JSON.stringify({ step_index: step, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: at, content: `Created At: x\nCompleted At: x\n${text}` })
  const denied = (step: number) =>
    JSON.stringify({ step_index: step, source: 'MODEL', type: 'GENERIC', status: 'ERROR', error: 'permission check failed for mcp "wusel/show_in_panel"', created_at: at, content: 'Encountered error' })
  const answer = JSON.stringify({ card: 'file', path: '/w/notes/plan.md', lines: '3', shown: 'A card …' }, null, 1)
  const items = [
    ...parse(JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: at, content: '<USER_REQUEST>\nlook\n</USER_REQUEST>' })),
    ...parse(call(1, { kind: 'file', path: '/w/notes/plan.md', line: 3 })),
    ...parse(done(2, answer)),
    ...parse(call(3, { kind: 'url', url: 'https://example.com' })),
    ...parse(denied(4))
  ]
  const rows = chatRows(items).rows.filter((r) => r.k === 'panel')
  assert.equal(rows.length, 2)
  const [file, url] = rows.map((r) => (r.k === 'panel' ? panelCard(r.call) : null))
  assert.deepEqual(file?.target, { kind: 'file', path: '/w/notes/plan.md', line: 3, end: null })
  assert.equal(url, null, 'the denied call shows as a plain row')
})

// ---- Against the disk

const ws = join(tmp, 'ws')
const repo = join(ws, 'app')
const other = join(ws, 'lib')
mkdirSync(join(repo, '.git'), { recursive: true })
mkdirSync(join(repo, 'src', 'deep'), { recursive: true })
mkdirSync(join(other, '.hg'), { recursive: true })
mkdirSync(join(other, 'pkg'), { recursive: true })
mkdirSync(join(ws, 'plain'), { recursive: true })
writeFileSync(join(repo, 'src', 'a.ts'), 'one\ntwo\nthree\n')
writeFileSync(join(ws, 'outside.md'), '# notes\n')
const session = { dir: repo, cwd: null, worktree: null }
const none = async (): Promise<null> => null
const check = (a: Record<string, unknown>, s: Parameters<typeof checkTarget>[0] = session, find: Parameters<typeof checkTarget>[2] = none) =>
  checkTarget(s, panelArgs(a) as PanelShow, find)
const refusal = (p: Promise<unknown>): Promise<string> => p.then(
  () => 'accepted',
  (e: Error) => e.message
)

test('disk: files are found from the session folder, absolute ones anywhere, and their lines checked', async () => {
  assert.deepEqual(await check({ kind: 'file', path: 'src/a.ts', line: 2, end_line: 3 }), { card: 'file', path: join(repo, 'src', 'a.ts'), lines: '2-3' })
  assert.equal((await check({ kind: 'file', path: join(ws, 'outside.md') })).path, join(ws, 'outside.md'))
  // The worktree a session works in counts as its folder too.
  assert.equal((await check({ kind: 'file', path: 'a.ts' }, { dir: ws, cwd: null, worktree: { path: join(repo, 'src') } as never })).path, join(repo, 'src', 'a.ts'))
  assert.match(await refusal(check({ kind: 'file', path: 'src/nope.ts' })), /no file src\/nope.ts in this session's folder/)
  assert.match(await refusal(check({ kind: 'file', path: join(ws, 'nope.md') })), /no file/)
  assert.match(await refusal(check({ kind: 'file', path: 'src' })), /is a folder/)
  assert.match(await refusal(check({ kind: 'file', path: 'src/a.ts', line: 4 })), /has 3 lines; line 4 is past its end/)
  assert.equal(expand('~/x', '/w'), join(homedir(), 'x'))
})

test('disk: changes in the own repository or another git or hg one; anything else refused', async () => {
  assert.deepEqual(await check({ kind: 'changes', range: 'HEAD~2..' }), { card: 'changes', repo, vcs: 'git', own: true, range: 'HEAD~2..' })
  assert.deepEqual(await check({ kind: 'changes', repo: join(other, 'pkg') }), { card: 'changes', repo: other, vcs: 'hg', own: false, range: 'working copy' })
  assert.equal((await check({ kind: 'changes', repo: '../lib' })).repo, other, 'relative to the session folder')
  assert.equal((await check({ kind: 'changes', repo: join(repo, 'src') })).own, true)
  assert.match(await refusal(check({ kind: 'changes', repo: join(ws, 'plain') })), /not in a git or Mercurial repository/)
  assert.match(await refusal(check({ kind: 'changes', repo: join(ws, 'gone') })), /is not a folder/)
  assert.match(await refusal(check({ kind: 'changes' }, { dir: join(ws, 'plain'), cwd: null, worktree: null })), /pass repo/)
})

test('disk: a task must be one the session has', async () => {
  const find = async (id: string) => (id === 'b1' ? { id, name: 'npm run dev' } : null)
  assert.deepEqual(await check({ kind: 'task', task: 'b1' }, session, find), { card: 'task', task: 'b1', name: 'npm run dev' })
  assert.match(await refusal(check({ kind: 'task', task: 'b2' }, session, find)), /no background task, subagent or helper with the id b2/)
})
