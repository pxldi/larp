// Calls in the background: the three ways Claude Code words a moved command, the structured id the daemon reads,
// the tasks list, and when the "Run in background" button shows.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { background, backgroundId, bgControl, bgTaskInText, BG_DELAY, BG_WAIT, stoppedTask } from '../shared/background.mts'
import { chatRows } from '../shared/chat.mts'
import { parse } from '../daemon/transcript.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

// Verbatim from a Claude Code 2.1.280 transcript, after Ctrl+B on a running Bash call (path shortened).
const ctrlB = 'Command was manually backgrounded by user with ID: bo7kwmp1s. Output is being written to: /tmp/claude-1000/x/tasks/bo7kwmp1s.output.'
const notification =
  '<task-notification>\n<task-id>bo7kwmp1s</task-id>\n<tool-use-id>toolu_012bzJwocA4eRMAAqJRXiZPy</tool-use-id>\n' +
  '<output-file>/tmp/claude-1000/x/tasks/bo7kwmp1s.output</output-file>\n<status>completed</status>\n' +
  '<summary>Background command "Merge PR 201" completed (exit code 0)</summary>\n</task-notification>'

test('every wording of a command moved to the background names its task', () => {
  assert.equal(bgTaskInText(ctrlB), 'bo7kwmp1s')
  assert.equal(bgTaskInText('Command running in background with ID: b1x2. Output is being written to: /t/b1x2.output'), 'b1x2')
  assert.equal(bgTaskInText('Command was moved to the background (ID: bq9) so that a message that arrived while it was running can reach you'), 'bq9')
  assert.equal(bgTaskInText('total 12\ndrwxr-xr-x 2 me me 4096 .'), null)
  // Output that quotes the phrase further down is not a move.
  assert.equal(bgTaskInText('log:\nCommand running in background with ID: zz'), null)
})

test('the id the daemon read wins; agents fall back to the launch receipt', () => {
  assert.equal(backgroundId({ id: 't1', text: 'anything', bg: 'b7' }, 'Bash'), 'b7')
  assert.equal(backgroundId({ id: 't1', text: ctrlB }, 'Bash'), 'bo7kwmp1s')
  assert.equal(backgroundId({ id: 't2', text: 'Async agent launched successfully.\nagentId: a1' }, 'Agent'), 't2')
  assert.equal(backgroundId({ id: 't2', text: 'The report' }, 'Agent'), null)
  assert.equal(backgroundId({ id: 't3', text: ctrlB }, 'Read'), 'bo7kwmp1s')
})

test('the daemon carries backgroundTaskId and an agent launch from the record', () => {
  const rec = (content: string, toolUseResult: unknown) => ({
    type: 'user',
    uuid: 'u1',
    timestamp: '2026-09-22T18:22:45.205Z',
    message: { role: 'user', content: [{ tool_use_id: 'toolu_1', type: 'tool_result', content, is_error: false }] },
    toolUseResult
  })
  const [bash] = parse(rec(ctrlB, { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bo7kwmp1s', backgroundedByUser: true }) as never)
  assert.equal(bash.k === 'result' && bash.bg, 'bo7kwmp1s')
  const [agent] = parse(rec('Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'a903c' }) as never)
  assert.equal(agent.k === 'result' && agent.bg, 'a903c')
  const [plain] = parse(rec('done', { stdout: 'done', stderr: '' }) as never)
  assert.equal(plain.k === 'result' && plain.bg, undefined)
})

const at = new Date().toISOString()
const bash: TranscriptItem = { k: 'tool', id: 'toolu_012bzJwocA4eRMAAqJRXiZPy', at, name: 'Bash', tool: 'Bash', summary: '', args: { command: 'sleep 60' } }

test('a command moved by Ctrl+B is listed until its notification', () => {
  const moved: TranscriptItem[] = [
    { k: 'user', id: 'u', at, text: 'go' },
    bash,
    { k: 'result', id: bash.id, at, ok: true, text: ctrlB, bg: 'bo7kwmp1s' }
  ]
  assert.deepEqual(background(moved).map((b) => b.tool.id), [bash.id])
  assert.deepEqual(background([...moved, { k: 'user', id: 'n', at, text: notification }]), [])
  // Without the daemon's id (an older daemon), the text alone does it.
  const old = moved.map((it) => (it.k === 'result' ? { ...it, bg: undefined } : it))
  assert.equal(background(old).length, 1)
})

test('an agent moved to the background is listed under its agent id and ends with its tool use id', () => {
  const ag: TranscriptItem = { k: 'tool', id: 'toolu_a', at, name: 'Agent', tool: 'Agent', summary: '', args: {} }
  const items: TranscriptItem[] = [ag, { k: 'result', id: 'toolu_a', at, ok: true, text: 'Async agent launched successfully.', bg: 'a903c' }]
  assert.equal(background(items).length, 1)
  const done = '<task-notification>\n<task-id>other</task-id>\n<tool-use-id>toolu_a</tool-use-id>\n<status>completed</status>\n</task-notification>'
  assert.equal(background([...items, { k: 'user', id: 'n', at, text: done }]).length, 0)
  // The card keeps running instead of showing the receipt as the agent's result.
  const row = chatRows(items).rows.find((r) => r.k === 'agents')
  assert.ok(row?.k === 'agents' && row.calls[0].launched && !row.calls[0].result)
})

test('a task stopped with TaskStop leaves the list; it gets no notification', () => {
  const run: TranscriptItem = { k: 'tool', id: 'toolu_b', at, name: 'Bash', tool: 'Bash', summary: '', args: { command: 'python3 -m http.server', run_in_background: true } }
  const started: TranscriptItem[] = [run, { k: 'result', id: 'toolu_b', at, ok: true, text: 'Command running in background with ID: bx1', bg: 'bx1' }]
  assert.equal(background(started).length, 1)
  const stopped = 'Successfully stopped task: bx1 (python3 -m http.server)'
  const stop = (args: Record<string, unknown>, text = stopped): TranscriptItem[] => [
    { k: 'tool', id: 'toolu_s', at, name: 'TaskStop', tool: 'TaskStop', summary: '', args },
    { k: 'result', id: 'toolu_s', at, ok: true, text }
  ]
  assert.deepEqual(background([...started, ...stop({ task_id: 'bx1' })]), [])
  // Older Claude Code named the argument shell_id; without either, the result text names the task.
  assert.deepEqual(background([...started, ...stop({ shell_id: 'bx1' })]), [])
  assert.deepEqual(background([...started, ...stop({})]), [])
  // Stopping another task leaves this one running.
  assert.equal(background([...started, ...stop({ task_id: 'other' }, 'Successfully stopped task: other (x)')]).length, 1)
  assert.equal(stoppedTask({}, '{"message":"Successfully stopped task: b1elvrux8 (sleep 9)","task_id":"b1elvrux8"}'), 'b1elvrux8')
})

test('a chat call carries the time it was made', () => {
  const row = chatRows([bash]).rows[0]
  assert.equal(row.k === 'tools' && row.calls[0].at, at)
})

test('the button shows after the delay, only for commands and agents, and waits once sent', () => {
  const t0 = 1_000_000
  const at = (o: { tool?: string; startedAt?: number; shownAt?: number; now: number; sentAt?: number | null }) =>
    bgControl({ tool: o.tool ?? 'Bash', startedAt: o.startedAt ?? t0, shownAt: o.shownAt ?? t0, now: o.now, sentAt: o.sentAt ?? null })
  assert.equal(at({ now: t0 + BG_DELAY - 1 }), 'none')
  assert.equal(at({ now: t0 + BG_DELAY }), 'button')
  assert.equal(at({ tool: 'Agent', now: t0 + 5000 }), 'button')
  assert.equal(at({ tool: 'Read', now: t0 + 60_000 }), 'none')
  // A call that waited 20 s on a permission prompt: the delay starts when it shows as running again.
  assert.equal(at({ shownAt: t0 + 20_000, now: t0 + 21_000 }), 'none')
  assert.equal(at({ shownAt: t0 + 20_000, now: t0 + 20_000 + BG_DELAY }), 'button')
  // Sent: every call that was running then waits for the transcript.
  const sentAt = t0 + 4000
  assert.equal(at({ now: sentAt + 1000, sentAt }), 'sent')
  // A row that first shows after the click (a tool run opened later) still knows its call was moved.
  assert.equal(at({ shownAt: sentAt + 500, now: sentAt + 600, sentAt }), 'sent')
  // A call that started after the key went is not affected by it.
  assert.equal(at({ startedAt: sentAt + 10, shownAt: sentAt + 10, now: sentAt + 5000, sentAt }), 'button')
  // The transcript never showed the move: the button comes back.
  assert.equal(at({ now: sentAt + BG_WAIT, sentAt }), 'button')
})
