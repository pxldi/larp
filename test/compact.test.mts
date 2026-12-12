// A compaction in a Claude Code transcript: the summary Claude Code writes as a user record is a divider in the
// chat, never a prompt of mine, and the turn it lands in goes on.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLines, projectDirName, transcriptPath } from '../daemon/transcript.mts'
import { chatRows, endedTurn } from '../shared/chat.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

const INTRO =
  'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.'
const SUMMARY = `${INTRO}\n\nSummary:\n1. **Primary Request and Intent:**\n   Rate limit the public API.\n\n2. **Pending Tasks:**\n   - Run the tests.`
const line = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, timestamp: '2026-08-25T18:00:33.521Z', ...r })

// The records of a manual /compact as Claude Code 2.1 writes them.
const MANUAL = [
  line({ type: 'user', uuid: 'p1', message: { role: 'user', content: 'Rate limit the public API' } }),
  line({ type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } }),
  line({ type: 'system', subtype: 'turn_duration', uuid: 't1', durationMs: 4000 }),
  line({ type: 'system', subtype: 'compact_boundary', uuid: 'b1', content: 'Conversation compacted', isMeta: false, compactMetadata: { trigger: 'manual' } }),
  line({ type: 'user', uuid: 's1', isVisibleInTranscriptOnly: true, isCompactSummary: true, message: { role: 'user', content: SUMMARY } }),
  line({ type: 'user', uuid: 'c0', isMeta: true, message: { role: 'user', content: '<local-command-caveat>Caveat: …</local-command-caveat>' } }),
  line({ type: 'user', uuid: 'c1', message: { role: 'user', content: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>' } }),
  line({ type: 'user', uuid: 'c2', message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' } })
]

test('the summary after a compaction is a compact item, not a prompt', () => {
  const items = parseLines(MANUAL)
  const compact = items.filter((i) => i.k === 'compact')
  assert.equal(compact.length, 1)
  assert.deepEqual(compact[0], {
    k: 'compact',
    id: 's1',
    at: '2026-08-25T18:00:33.521Z',
    text: '1. **Primary Request and Intent:**\n   Rate limit the public API.\n\n2. **Pending Tasks:**\n   - Run the tests.'
  })
  assert.ok(!items.some((i) => i.k === 'user' && i.text.includes('continued from a previous conversation')))
})

test('a summary without isCompactSummary is still found by its opening line', () => {
  const [it] = parseLines([line({ type: 'user', uuid: 's2', message: { role: 'user', content: [{ type: 'text', text: SUMMARY }] } })])
  assert.equal(it.k, 'compact')
  assert.ok(it.k === 'compact' && it.text.startsWith('1. **Primary Request'))
})

test('a prompt that only mentions the phrase stays a prompt', () => {
  const text = `Why does Claude say "${INTRO}"?`
  const [it] = parseLines([line({ type: 'user', uuid: 'p2', message: { role: 'user', content: text } })])
  assert.deepEqual(it, { k: 'user', id: 'p2', at: '2026-08-25T18:00:33.521Z', text })
})

test('a manual compaction is one divider: the /compact command after it adds no second one', () => {
  const { rows, turnStart } = chatRows(parseLines(MANUAL))
  assert.deepEqual(
    rows.map((r) => r.k),
    ['user', 'assistant', 'turn', 'compact']
  )
  // The turn before the compaction ended, so none of its rows belongs to a turn that still runs.
  assert.equal(turnStart, rows.length)
  // The turn before it is not the one the transcript ends with: the divider comes after it.
  assert.equal(endedTurn(parseLines(MANUAL)), null)
})

test('an auto compaction in the middle of a turn does not start a turn', () => {
  const at = '2026-01-01T10:00:00Z'
  const items: TranscriptItem[] = [
    { k: 'user', id: 'u1', at, text: 'Fix the flaky test' },
    { k: 'tool', id: 't1', at, name: 'Read', tool: 'Read', summary: '', args: {} },
    { k: 'result', id: 't1', at, ok: true, text: 'ok' },
    { k: 'compact', id: 's1', at, text: 'Summary' },
    { k: 'tool', id: 't2', at, name: 'Bash', tool: 'Bash', summary: '', args: { command: 'npm test' } }
  ]
  const { rows, turnStart } = chatRows(items)
  assert.deepEqual(
    rows.map((r) => r.k),
    ['user', 'tools', 'compact', 'tools']
  )
  // Calls after the divider still belong to the turn of my prompt, so they can show as running.
  assert.equal(turnStart, 0)
})

test('without a summary (agy) /compact still leaves its note', () => {
  const at = '2026-01-01T10:00:00Z'
  const { rows } = chatRows([
    { k: 'user', id: 'u1', at, text: 'hi' },
    { k: 'compact', id: 's1', at, text: 'Summary' },
    { k: 'user', id: 'u2', at, text: 'next' },
    { k: 'user', id: 'u3', at, text: '/compact' }
  ])
  assert.deepEqual(rows.at(-1), { k: 'note', id: 'u3', text: 'Conversation compacted' })
})

test('transcriptPath: Claude Code turns every character but letters and digits into a dash', () => {
  assert.equal(projectDirName('/home/demo/projects/homeplant_watering'), '-home-demo-projects-homeplant-watering')
  assert.equal(projectDirName('/home/demo/.config/app v2'), '-home-demo--config-app-v2')
  assert.ok(transcriptPath('/home/demo/a_b', 'x', '/cfg').replaceAll('\\', '/').endsWith('/cfg/projects/-home-demo-a-b/x.jsonl'))
  assert.equal(projectDirName('C:\\Users\\demo\\acme-api'), 'C--Users-demo-acme-api')
})
