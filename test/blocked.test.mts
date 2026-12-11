// Calls Claude Code's auto mode blocked: read from the transcript, shown as their own chat rows with a notice at the
// end of the turn, carried on the session for the list, the notification and the manager. The transcript records in
// fixtures/cc345-automode-blocked.jsonl have the shape Claude Code 2.1.345 writes (demo content); the screens are
// recorded from 2.1.345 with a fresh config and a fake Messages API.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseLines } from '../daemon/transcript.mts'
import {
  blockedBody,
  blockedCategory,
  blockedLabel,
  categoryName,
  endedBlocked,
  PERMISSION_TABS,
  RECENT_TAB,
  TurnBlocks
} from '../shared/blocked.mts'
import { chatRows, summarize, summaryText } from '../shared/chat.mts'
import { ringFor } from '../shared/held.mts'
import { batchText, eventsOf, snapOf, stillTrue } from '../shared/manager.mts'
import { larpNote } from '../shared/manager-note.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { readScreen } from '../shared/screen.mts'

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const lines = fixture('cc345-automode-blocked.jsonl').split('\n').filter(Boolean)
const items = parseLines(lines)
/** The items up to and including the n-th turn end. */
const upToTurn = (n: number): TranscriptItem[] => {
  let seen = 0
  const i = items.findIndex((it) => it.k === 'turn' && ++seen === n)
  return items.slice(0, i + 1)
}

test('a blocked call is a result with the category auto mode named; other results are not', () => {
  const results = items.filter((i) => i.k === 'result')
  assert.deepEqual(
    results.map((r) => (r.k === 'result' ? [r.ok, r.blocked ?? null] : null)),
    [
      [false, 'Destructive or Unwanted Actions'],
      [false, 'Irreversible Local Destruction'],
      [true, null]
    ]
  )
})

test('the category comes from the text first, then from the record; an unchecked call is no block', () => {
  assert.equal(blockedCategory('Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Git Destructive]. If you…'), 'Git Destructive')
  // 2.1.321 wrote no classifierCategory; the text has it all the same. Without the text, the record's slug.
  assert.equal(blockedCategory('Denied.', { toolDenialKind: 'automode-blocked', permissionDecision: { classifierCategory: 'destructive_or_unwanted_actions' } }), 'Destructive or Unwanted Actions')
  assert.equal(blockedCategory('Denied.', { toolDenialKind: 'automode-blocked' }), 'Auto mode')
  // "automode-unavailable": the check failed for a moment; Claude retries, nothing is for the user to review.
  assert.equal(blockedCategory('Bash was not run: the auto mode classifier gave no verdict (error), so auto mode cannot determine the safety of Bash.', { toolDenialKind: 'automode-unavailable' }), null)
  assert.equal(blockedCategory('exit 1'), null)
  assert.equal(categoryName('irreversible_deletion_general'), 'Irreversible Deletion General')
  assert.equal(categoryName('merge_without_review'), 'Merge Without Review')
})

test('the chat: a blocked call on its own line, a notice at the end of its turn, no "failed"', () => {
  const rows = chatRows(items).rows
  const kinds = rows.map((r) => (r.k === 'tools' ? `tools:${r.calls.length}` : r.k))
  assert.deepEqual(kinds, [
    'user', 'blocked', 'assistant', 'blocks', 'turn',
    // Claude went another way after the block: the call that ran stays in a run of its own.
    'user', 'blocked', 'tools:1', 'assistant', 'blocks', 'turn',
    'user', 'assistant', 'turn'
  ])
  const first = rows.find((r) => r.k === 'blocked')
  assert.equal(first?.k === 'blocked' && first.call.result?.blocked, 'Destructive or Unwanted Actions')
  assert.equal(first?.k === 'blocked' && first.call.args.command, 'git commit -am "docs: release notes" && python3 tools/ship.py')
  const notice = rows.find((r) => r.k === 'blocks')
  assert.ok(notice?.k === 'blocks' && notice.ended && notice.calls.length === 1)
})

test('a run with a blocked call in the middle splits around it, and keeps its first id', () => {
  const at = '2026-12-11T18:00:00Z'
  const t = (id: string): TranscriptItem => ({ k: 'tool', id, at, name: 'Bash', tool: 'Bash', summary: '', args: { command: id } })
  const r = (id: string, blocked?: string): TranscriptItem => ({ k: 'result', id, at, ok: !blocked, text: blocked ? 'denied' : 'ok', ...(blocked ? { blocked } : {}) })
  const rows = chatRows([{ k: 'user', id: 'u', at, text: 'go' }, t('a'), r('a'), t('b'), r('b', 'Git Destructive'), t('c'), r('c')]).rows
  assert.deepEqual(
    rows.map((x) => `${x.k}:${x.id}`),
    // No turn end yet: the notice is there, marked open; the view shows it once Claude stopped working.
    ['user:u', 'tools:g-a', 'blocked:b-b', 'tools:g-c', 'blocks:blocks-b']
  )
  const last = rows.at(-1)
  assert.equal(last?.k === 'blocks' && last.ended, false)
})

test('a run summary counts blocked calls apart from failed ones', () => {
  const call = (blocked?: string, ok = true) => ({ id: Math.random().toString(), name: 'Bash', tool: 'Bash', summary: '', args: {}, result: { ok, text: '', ...(blocked ? { blocked } : {}) } })
  const s = summarize([call(), call(undefined, false), call('Git Destructive', false)])
  assert.equal(s.failed, 1)
  assert.equal(s.blocked, 1)
  assert.equal(summaryText(s), 'Ran 3 commands, 1 failed, 1 blocked')
})

test('the turn\'s blocks follow the transcript in batches and start afresh with the next prompt', () => {
  const b = new TurnBlocks()
  const firstResult = items.findIndex((i) => i.k === 'result')
  assert.equal(b.add(items.slice(0, firstResult)), false, 'the prompt and the call: nothing blocked yet')
  assert.equal(b.add(upToTurn(1).slice(firstResult)), true)
  assert.deepEqual(b.value, {
    at: '2026-12-11T18:00:09.000Z',
    category: 'Destructive or Unwanted Actions',
    tool: 'Bash',
    command: 'git commit -am "docs: release notes" && python3 tools/ship.py',
    count: 1
  })
  b.add(upToTurn(2).slice(upToTurn(1).length))
  assert.equal(b.value?.category, 'Irreversible Local Destruction', 'a new prompt dropped the old block')
  assert.equal(b.value?.command, 'rm -rf build')
  b.add(items.slice(upToTurn(2).length))
  assert.equal(b.value, null, 'a turn without blocks')
  // A turn a background event started (a finished command) keeps the block the user has not answered yet.
  const w = new TurnBlocks()
  const at = '2026-12-11T18:05:00Z'
  w.add(upToTurn(1))
  w.add([
    { k: 'user', id: 'w1', at, text: '<task-notification>\n<status>completed</status>\n</task-notification>' },
    { k: 'assistant', id: 'w2', at, text: 'The build finished.' },
    { k: 'turn', id: 'w3', at, ms: 2000 }
  ])
  assert.equal(w.value?.category, 'Destructive or Unwanted Actions')
  // A notification that lands right after a call is handed over mid-turn: the block stays.
  const c = new TurnBlocks()
  c.add([...items.slice(0, firstResult + 1), { k: 'user', id: 'n', at, text: '<task-notification>\n<status>completed</status>\n</task-notification>' }])
  assert.equal(c.value?.count, 1)
})

const sess = (o: Partial<Session> = {}): Session => ({
  id: '11111111-0000-4000-8000-0000000000b1',
  key: null,
  name: 'Ship the release notes',
  dir: '/home/demo/acme',
  prompt: null,
  createdAt: '2026-12-11T17:00:00Z',
  status: 'waiting',
  statusAt: '2026-12-11T18:00:12Z',
  running: true,
  remote: null,
  ...o
})
const blocked = { at: '2026-12-11T18:00:09Z', category: 'Destructive or Unwanted Actions', tool: 'Bash', command: 'python3 tools/ship.py', count: 1 }

test('outside the chat the block shows once the turn is over: label, notification text', () => {
  assert.deepEqual(endedBlocked(sess({ blocked })), blocked)
  assert.equal(endedBlocked(sess({ blocked, status: 'working' })), null, 'Claude may still find another way')
  assert.equal(endedBlocked(sess({ blocked, running: false })), null)
  assert.equal(endedBlocked(sess({ blocked, ask: { title: 'Bash command', question: null, detail: null } })), null, 'a prompt on screen comes first')
  assert.equal(blockedLabel(blocked), 'blocked: Destructive or Unwanted Actions')
  assert.equal(blockedLabel({ ...blocked, count: 2 }), 'blocked: Destructive or Unwanted Actions (2 calls)')
  assert.equal(blockedBody(blocked), 'Blocked by auto mode: Destructive or Unwanted Actions\npython3 tools/ship.py')
})

test('a blocked turn rings "your turn" once, also when a background event started it', () => {
  const working = sess({ status: 'working', statusAt: '2026-12-11T18:00:00Z', blocked })
  assert.equal(ringFor(working, sess({ blocked })), 'waiting')
  assert.equal(ringFor(working, sess({ wake: true })), null, 'a wake without a block stays quiet')
  assert.equal(ringFor(working, sess({ wake: true, blocked })), 'waiting', 'nothing goes on until the user acts')
  assert.equal(ringFor(sess({ blocked }), sess({ blocked })), null, 'the same state rings no second time')
  // A later wake turn without a block of its own, the old one still unanswered: no second "your turn".
  const later = sess({ status: 'working', statusAt: '2026-12-11T18:05:00Z', blocked })
  assert.equal(ringFor(later, sess({ wake: true, blocked })), null)
  assert.equal(ringFor(later, sess({ wake: true, blocked: { ...blocked, at: '2026-12-11T18:05:03Z', count: 2 } })), 'waiting', 'a new block in it rings')
})

test('the manager hears of a block once, and the line reads back as its own event', () => {
  const prev = snapOf(sess({ status: 'working', blocked }))
  const now = sess({ blocked })
  const events = eventsOf(prev, now, 0)
  assert.deepEqual(events.map((e) => [e.k, e.text]), [
    ['finished', ''],
    ['blocked', 'Destructive or Unwanted Actions: python3 tools/ship.py']
  ])
  assert.deepEqual(eventsOf(snapOf(now), now, 1), [], 'nothing new')
  const e = events[1]
  assert.equal(stillTrue(e, now), true)
  assert.equal(stillTrue(e, sess({ blocked: null })), false, 'the next prompt cleared it')
  const text = batchText([e], () => now, null)
  assert.match(text, /was blocked by auto mode: "Destructive or Unwanted Actions: python3 tools\/ship\.py"/)
  const part = larpNote(text)?.parts[0]
  assert.deepEqual(part?.events.map((x) => [x.k, x.what, x.quote]), [['blocked', 'was blocked by auto mode', 'Destructive or Unwanted Actions: python3 tools/ship.py']])
})

test('/permissions as recorded: the tabs and the "Recently blocked" tab are found; neither reads as a prompt', () => {
  const allow = JSON.parse(fixture('cc345-permissions.json')) as string[]
  const recent = JSON.parse(fixture('cc345-permissions-recent.json')) as string[]
  assert.ok(PERMISSION_TABS.test(allow.join('\n')))
  assert.ok(!RECENT_TAB.test(allow.join('\n')), 'it opens on Allow')
  assert.ok(RECENT_TAB.test(recent.join('\n')))
  // Not a menu LARP can show as a card: the Review button shows the Terminal view instead.
  assert.equal(readScreen(allow).prompt, null)
  assert.equal(readScreen(recent).prompt, null)
  // A resumed session draws the block from the transcript; the screen asks nothing.
  const resumed = JSON.parse(fixture('cc345-blocked-resumed.json')) as string[]
  assert.ok(resumed.some((l) => l.includes('Blocked by auto mode')))
  assert.equal(readScreen(resumed).prompt, null)
  assert.equal(readScreen(resumed).mode, 'auto')
})

test('the plain permission prompt still reads as before', () => {
  const bash = JSON.parse(fixture('cc345-bash.json')) as string[]
  const p = readScreen(bash).prompt
  assert.ok(p)
  assert.ok(p.choices.length >= 2)
})
