// Where the turn Claude is in began, for the working line's clock, the current call and the live rows. A turn ends
// with Claude Code's turn_duration record or an interrupt; a notification Claude Code puts in by itself starts one
// only after that, never in the middle of one.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLines } from '../daemon/transcript.mts'
import { chatRows, currentTurn, turnStartTime } from '../shared/chat.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { currentTool } from '../src/renderer/src/office/plan.mts'

const T0 = Date.parse('2026-12-09T08:00:00Z')
/** Minute `m` of the morning. */
const min = (m: number): string => new Date(T0 + m * 60_000).toISOString()
let n = 0
const user = (m: number, text: string): TranscriptItem => ({ k: 'user', id: `u${++n}`, at: min(m), text })
const say = (m: number, text = 'Done.'): TranscriptItem => ({ k: 'assistant', id: `m${++n}`, at: min(m), text })
const tool = (m: number, name = 'Bash', id = `t${++n}`): TranscriptItem => ({ k: 'tool', id, at: min(m), name, tool: name, summary: '', args: {} })
const result = (m: number, id: string): TranscriptItem => ({ k: 'result', id, at: min(m), ok: true, text: 'ok' })
const turn = (m: number, ms = 60_000): TranscriptItem => ({ k: 'turn', id: `turn${++n}`, at: min(m), ms })
const notification = (m: number, task = 'b1'): TranscriptItem =>
  user(m, `<task-notification>\n<task-id>${task}</task-id>\n<status>completed</status>\n<summary>Background command "Run the tests" completed (exit code 0)</summary>\n</task-notification>`)

/** The turn's first item, by its text or kind. */
const startOf = (items: TranscriptItem[]): string | null => {
  const t = currentTurn(items)
  const it = items[t.start]
  return it ? (it.k === 'user' ? it.text.slice(0, 19) : it.k) : null
}

/** An old turn: a prompt at 8:00, two calls, the answer and Claude Code's turn record at 8:05. */
const old = (): TranscriptItem[] => {
  const a = tool(1)
  return [user(0, 'Fix the flaky test'), a, result(2, a.id), say(5), turn(5, 300_000)]
}

test('a typed prompt starts a turn', () => {
  const items = [...old(), user(130, 'Now the docs')]
  assert.equal(startOf(items), 'Now the docs')
  assert.equal(turnStartTime(items, T0 + 131 * 60_000, T0 + 131 * 60_000), T0 + 130 * 60_000)
})

test('a task notification after the last turn ended starts the next one', () => {
  // The case behind "2h 13m": the clock ran from the prompt two hours before the notification.
  const items = [...old(), notification(133)]
  assert.equal(startOf(items), '<task-notification>')
  const now = T0 + 133.5 * 60_000
  assert.equal(turnStartTime(items, now - 2_000, now), T0 + 133 * 60_000)
  // The calls it makes belong to it; the old turn's do not.
  const b = tool(134)
  assert.equal(currentTool([...items, b])?.id, b.id)
})

test('a task notification without a turn record after a reply starts a turn too', () => {
  // agy writes no turn records, and an older Claude Code ended some turns without one.
  const items = [user(0, 'Fix the flaky test'), say(5), notification(120)]
  assert.equal(startOf(items), '<task-notification>')
})

test('a notification right after a call or its result was handed over mid-turn', () => {
  const a = tool(1)
  const running = [user(0, 'Fix the flaky test'), a, notification(2)]
  assert.equal(startOf(running), 'Fix the flaky test')
  assert.equal(currentTool(running)?.id, a.id)
  const after = [user(0, 'Fix the flaky test'), a, result(2, a.id), notification(3)]
  assert.equal(startOf(after), 'Fix the flaky test')
})

test('two notifications in a row start one turn, at the first', () => {
  const items = [...old(), notification(130, 'b1'), notification(130.2, 'b2')]
  assert.equal(currentTurn(items).start, 5)
})

test('a prompt and a notification before Claude answers: the prompt started the turn', () => {
  const items = [...old(), user(130, 'Now the docs'), notification(130.5)]
  assert.equal(startOf(items), 'Now the docs')
})

test('settings typed between two turns do not start one', () => {
  const items = [...old(), user(60, '/effort high'), user(61, '/model opus'), notification(130)]
  assert.equal(startOf(items), '<task-notification>')
  // Without the notification yet the turn has not reached the transcript.
  assert.equal(currentTurn([...old(), user(60, '/effort high')]).start, -1)
})

test('a scheduled task and other tagged messages start a turn after the last one', () => {
  const items = [...old(), user(130, '<scheduled-task name="morning">\nRun the check.\n</scheduled-task>')]
  assert.equal(startOf(items), '<scheduled-task nam')
})

test('an interrupt ends the turn', () => {
  const a = tool(1)
  const items = [user(0, 'Fix the flaky test'), a, result(2, a.id), user(2, '[Request interrupted by user for tool use]')]
  assert.deepEqual(currentTurn(items), { start: -1, from: 4, endedAt: min(2) })
  assert.equal(startOf([...items, notification(90)]), '<task-notification>')
  assert.equal(startOf([...items, user(90, 'Try again')]), 'Try again')
})

test('a typed prompt starts a turn even after a call without a result', () => {
  // A process that died mid-call and was resumed: there is no turn record, but the new prompt is a new turn.
  const items = [user(0, 'Fix the flaky test'), tool(1), user(120, 'Go on')]
  assert.equal(startOf(items), 'Go on')
  assert.equal(currentTool(items), null)
})

test('agy: prompts and replies, no turn records', () => {
  const a = tool(1, 'Read')
  const items = [user(0, 'Read the README'), a, result(1, a.id), say(2), user(90, 'And the docs'), say(91)]
  assert.equal(startOf(items), 'And the docs')
})

test('before the turn reaches the transcript the clock counts from when the work began, not the last prompt', () => {
  const items = old()
  assert.deepEqual(currentTurn(items), { start: -1, from: 5, endedAt: min(5) })
  const now = T0 + 133 * 60_000
  // The app saw the work start a moment ago.
  assert.equal(turnStartTime(items, now - 3_000, now), now - 3_000)
  // The app's own moment is from before the last turn ended (it mounted then): the end bounds it.
  assert.equal(turnStartTime(items, T0, now), T0 + 5 * 60_000)
})

test('a start older than six hours or in the future is not trusted', () => {
  const items = [user(0, 'Fix the flaky test')]
  const now = T0 + 7 * 3_600_000
  assert.equal(turnStartTime(items, now - 1_000, now), now - 1_000)
  assert.equal(turnStartTime(items, T0 - 60_000, T0 - 120_000), T0 - 60_000)
})

test('the live rows begin at the notification that started the turn', () => {
  const ag = tool(1, 'Agent')
  // A foreground agent of the old turn never got its result (it was cut off); it must not run again.
  const items = [user(0, 'Fix the flaky test'), ag, say(5), turn(5), notification(130), tool(131)]
  const { rows, turnStart } = chatRows(items)
  assert.equal(rows[turnStart].k, 'note')
  assert.ok(rows.findIndex((r) => r.k === 'agents') < turnStart)
  // After a finished turn nothing is live.
  const done = chatRows([user(0, 'Fix the flaky test'), ag, say(5), turn(5)])
  assert.equal(done.turnStart, done.rows.length)
})

test('Claude Code records: the turn a notification starts after turn_duration', () => {
  const line = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, ...r })
  const lines = [
    line({ type: 'user', uuid: 'p1', timestamp: min(0), promptSource: 'typed', message: { role: 'user', content: 'Run the tests in the background' } }),
    line({ type: 'assistant', uuid: 'a1', timestamp: min(1), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'npm test', run_in_background: true } }] } }),
    line({ type: 'user', uuid: 'r1', timestamp: min(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Command running in background with ID: bmx1' }] } }),
    line({ type: 'assistant', uuid: 'a2', timestamp: min(2), message: { role: 'assistant', content: [{ type: 'text', text: 'The tests run in the background.' }] } }),
    line({ type: 'system', uuid: 's1', subtype: 'stop_hook_summary', timestamp: min(2) }),
    line({ type: 'system', uuid: 's2', subtype: 'turn_duration', durationMs: 120_000, timestamp: min(2) }),
    // Typed while Claude worked: Claude Code hands it over mid-turn as an attachment, which wusel does not show.
    line({ type: 'attachment', timestamp: min(1), attachment: { type: 'queued_command', prompt: 'also lint', commandMode: 'prompt' } }),
    // A wake-up from the host, isMeta: no item.
    line({ type: 'user', uuid: 'x1', isMeta: true, timestamp: min(60), message: { role: 'user', content: '<relay from="coordinator">x</relay>' } }),
    line({
      type: 'user',
      uuid: 'n1',
      timestamp: min(133),
      origin: { kind: 'task-notification' },
      promptSource: 'system',
      message: { role: 'user', content: '<task-notification>\n<task-id>bmx1</task-id>\n<tool-use-id>tu1</tool-use-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>' }
    }),
    line({ type: 'assistant', uuid: 'a3', timestamp: min(133.2), message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }] } })
  ]
  const items = parseLines(lines)
  assert.equal(startOf(items), '<task-notification>')
  const now = T0 + 133.5 * 60_000
  assert.equal(turnStartTime(items, now, now), T0 + 133 * 60_000)
})

test('Claude Code records: a slash command starts a turn, a bash-mode command leaves it to the app', () => {
  const line = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, ...r })
  const done = [
    line({ type: 'user', uuid: 'p1', timestamp: min(0), message: { role: 'user', content: 'Fix the flaky test' } }),
    line({ type: 'assistant', uuid: 'a1', timestamp: min(1), message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed.' }] } }),
    line({ type: 'system', uuid: 's1', subtype: 'turn_duration', durationMs: 60_000, timestamp: min(1) })
  ]
  const slash = parseLines([
    ...done,
    line({ type: 'user', uuid: 'c1', timestamp: min(90), message: { role: 'user', content: '<command-message>orient</command-message>\n<command-name>/orient</command-name>\n<command-args>next</command-args>' } }),
    line({ type: 'user', uuid: 'c2', isMeta: true, timestamp: min(90), message: { role: 'user', content: [{ type: 'text', text: '# Orient\n\nRead the spec.' }] } })
  ])
  assert.equal(startOf(slash), '/orient next')
  // `!cmd` records are left out of the chat; the clock counts from when the app saw the work start.
  const bash = parseLines([
    ...done,
    line({ type: 'user', uuid: 'b1', timestamp: min(90), message: { role: 'user', content: '<bash-input>ls</bash-input>' } }),
    line({ type: 'user', uuid: 'b2', timestamp: min(90), message: { role: 'user', content: '<bash-stdout>README.md</bash-stdout><bash-stderr></bash-stderr>' } })
  ])
  assert.equal(currentTurn(bash).start, -1)
  const now = T0 + 91 * 60_000
  assert.equal(turnStartTime(bash, T0 + 90 * 60_000, now), T0 + 90 * 60_000)
})
