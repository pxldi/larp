// The office: who sits where, what each blob does, and when a lead walks over to a helper.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { currentTool, doing, fit, poseOf, poseOfTool, seating, visitsIn } from '../src/renderer/src/office/plan.mts'

let n = 0
const at = (min: number): string => new Date(Date.UTC(2026, 11, 8, 10, min)).toISOString()
function s(over: Partial<Session> = {}): Session {
  n++
  return {
    id: `s${String(n).padStart(2, '0')}-0000-0000`,
    key: null,
    name: `session ${n}`,
    dir: '/work/repo',
    prompt: null,
    createdAt: at(n),
    status: 'working',
    statusAt: at(n),
    running: true,
    remote: null,
    ...over
  }
}
const tool = (id: string, name: string, args: Record<string, unknown> = {}, when = at(0)): TranscriptItem => ({ k: 'tool', id, at: when, name, tool: name, summary: '', args })
const result = (id: string, text = 'ok'): TranscriptItem => ({ k: 'result', id, at: at(0), ok: true, text })
const user = (text: string): TranscriptItem => ({ k: 'user', id: `u${text}`, at: at(0), text })

test('each kind of tool has its pose', () => {
  assert.equal(poseOfTool('Edit'), 'type')
  assert.equal(poseOfTool('Write'), 'type')
  assert.equal(poseOfTool('Read'), 'read')
  assert.equal(poseOfTool('Grep'), 'read')
  assert.equal(poseOfTool('WebFetch'), 'web')
  assert.equal(poseOfTool('mcp__playwright__browser_navigate'), 'web')
  assert.equal(poseOfTool('Bash'), 'command')
  assert.equal(poseOfTool(null), 'think')
  assert.equal(poseOfTool('mcp__larp__message_helper'), 'think')
  assert.equal(poseOfTool('mcp__quest__card'), 'type')
})

test('the session state wins over the tool', () => {
  assert.equal(poseOf(s(), 'working', 'Read'), 'read')
  assert.equal(poseOf(s({ status: 'attention' }), 'attention', 'Read'), 'hand')
  assert.equal(poseOf(s({ status: 'waiting' }), 'waiting', null), 'turn')
  assert.equal(poseOf(s({ status: 'waiting', waitsOn: { helpers: 2, agents: 0 } }), 'held', null), 'wait', 'its helpers work on: sits back, no tick')
  // Started but never asked anything: it dozes, where one that just finished its turn is awake.
  assert.equal(poseOf(s({ status: 'new' }), 'waiting', null), 'sleepy')
  assert.equal(poseOf(s({ running: false }), 'stopped', null), 'gone')
  assert.equal(poseOf(s({ running: false, queued: { after: [], model: null, effort: null, base: null, worktree: false } }), 'stopped', null), 'queued')
  assert.equal(poseOf(s({ asking: { id: 'q', question: 'Which branch?', gate: null, at: at(1) } }), 'working', null), 'ask')
})

test('the current tool is the last call of this turn without a result', () => {
  assert.equal(currentTool([user('go'), tool('a', 'Read'), result('a'), tool('b', 'Edit')])?.id, 'b')
  assert.equal(currentTool([user('go'), tool('a', 'Read'), result('a')]), null)
  // A tool from an earlier turn is over, even without a result.
  assert.equal(currentTool([tool('a', 'Bash'), user('next')]), null)
  // Notes and task notifications start with a tag and are not a new turn.
  assert.equal(currentTool([user('go'), tool('a', 'Bash'), user('<task-notification>x</task-notification>')])?.id, 'a')
})

test('the tooltip says what a call does', () => {
  assert.equal(doing({ tool: 'Edit', name: 'Edit', args: { file_path: '/a/b/server.ts' } }), 'Editing server.ts')
  assert.equal(doing({ tool: 'WebFetch', name: 'WebFetch', args: { url: 'https://example.com/x' } }), 'Fetching from example.com')
  assert.equal(doing({ tool: 'mcp__larp__message_helper', name: 'message_helper', args: {} }), 'Walking over to a helper')
})

test('a lead walks to the helper its new calls name, once each', () => {
  const lead = s({ kind: 'orchestrator' })
  const h1 = s({ parent: lead.id, key: 'KITE-7' })
  const h2 = s({ parent: lead.id })
  const other = s()
  const all = [lead, h1, h2, other]
  const now = Date.parse(at(1))
  const seen = new Set<string>()
  const items = [
    tool('t1', 'mcp__larp__message_helper', { session: h1.id, text: 'hi' }, at(1)),
    tool('t2', 'Read', {}, at(1)),
    tool('t3', 'mcp__larp__helper_status', { session: 'KITE-7' }, at(1)),
    tool('t4', 'mcp__larp__answer_helper', { session: h2.id.slice(0, 8) }, at(1)),
    tool('t5', 'mcp__larp__message_helper', { session: other.id }, at(1))
  ]
  // Two calls in a row to the same helper are one visit; someone else's session is no visit.
  assert.deepEqual(visitsIn(items, lead.id, all, seen, now), [h1.id, h2.id])
  assert.deepEqual(visitsIn(items, lead.id, all, seen, now), [])
})

test('history replayed on subscribe makes nobody walk', () => {
  const lead = s({ kind: 'orchestrator' })
  const h = s({ parent: lead.id })
  const seen = new Set<string>()
  const old = [tool('t1', 'mcp__larp__message_helper', { session: h.id }, at(0))]
  assert.deepEqual(visitsIn(old, lead.id, [lead, h], seen, Date.parse(at(5))), [])
  assert.ok(seen.has('t1'))
})

test('a lead walks to a new helper once its id is in the result', () => {
  const lead = s({ kind: 'orchestrator' })
  const h = s({ parent: lead.id })
  const seen = new Set<string>()
  const call = tool('t1', 'mcp__larp__start_helper', { dir: '/x', prompt: 'p' }, at(1))
  const now = Date.parse(at(1))
  assert.deepEqual(visitsIn([call], lead.id, [lead, h], seen, now), [])
  assert.deepEqual(visitsIn([call, result('t1', JSON.stringify({ id: h.id, name: 'x' }))], lead.id, [lead, h], seen, now), [h.id])
})

test('helpers sit next to their lead; sessions on their own share one group', () => {
  const a = s()
  const lead = s({ kind: 'orchestrator' })
  const b = s()
  const h1 = s({ parent: lead.id })
  const h2 = s({ parent: lead.id })
  const r = seating([h2, b, lead, h1, a])
  assert.deepEqual(r.pods, [
    { lead: null, desks: [a.id, b.id] },
    { lead: lead.id, desks: [lead.id, h1.id, h2.id] }
  ])
  assert.equal(r.away, 0)
})

test('archived sessions leave; stopped ones keep a desk while there is room', () => {
  const live = [s(), s()]
  const gone = [s({ running: false, statusAt: at(30) }), s({ running: false, statusAt: at(40) }), s({ running: false, statusAt: at(20) })]
  const arch = s({ archived: true, running: false })
  const r = seating([...live, ...gone, arch], 4)
  const shown = r.pods.flatMap((p) => p.desks)
  assert.ok(!shown.includes(arch.id))
  // Room for two stopped ones: the two stopped last.
  assert.ok(shown.includes(gone[0].id) && shown.includes(gone[1].id) && !shown.includes(gone[2].id))
  assert.equal(r.away, 1)
})

test('a stopped helper of a running lead stays with its team', () => {
  const lead = s({ kind: 'orchestrator' })
  const h = s({ parent: lead.id, running: false })
  const r = seating([lead, h, s(), s()], 3)
  assert.deepEqual(r.pods[0], { lead: lead.id, desks: [lead.id, h.id] })
})

const loose = (n: number) => [{ n, team: false }]

test('desks are large when few, smaller when many, and never tiny', () => {
  const one = fit(loose(1), 900, 600)
  const twelve = fit(loose(12), 900, 600)
  assert.equal(one, 300)
  assert.ok(twelve < one && twelve >= 112)
  assert.equal(fit(loose(80), 300, 200), 112)
})

test('a team on its rug needs room of its own', () => {
  // Ten desks alone fit at some size; split into a group and a team on a rug they need smaller desks.
  const alone = fit(loose(10), 1100, 700)
  const split = fit([{ n: 7, team: false }, { n: 3, team: true }], 1100, 700)
  assert.ok(split <= alone)
  // Whatever size it picks, the layout it assumed fits the floor.
  const d = fit([{ n: 10, team: false }, { n: 3, team: true }], 1100, 700)
  const cols = Math.floor((1100 + 18) / (d + 18))
  assert.ok(Math.ceil(10 / cols) * (d * 0.85 + 22) <= 700)
})
