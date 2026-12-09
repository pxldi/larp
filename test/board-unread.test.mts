// The unread count next to a board in the sidebar and on its tab (board/unread.mts): the tickets whose card shows
// the unread dot, among the cards the board shows. The events come from a real schnipsel tracker over a fake
// server, so "someone else" is decided where the app decides it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Activity } from '../shared/board.ts'
import type * as S from '../src/main/schnipsel/api.mts'
import { SchnipselTracker } from '../src/main/schnipsel/tracker.mts'
import { addActivity, boardBadge, readTicket, unreadCards, unreadCount, type Unread } from '../src/renderer/src/board/unread.mts'

const person = (id: number, name: string): S.Person => ({ id, username: name.toLowerCase(), name, email: null, avatarUrl: null })
const ME = person(1, 'Alex')
const SAM = person(2, 'Sam')
const SINCE = '2026-12-01T10:00:00.000Z'

let nextId = 100
const event = (cardKey: string, payload: Partial<S.SchnipselEvent>, extra: Partial<S.SchnipselEvent> = {}): S.SchnipselEvent =>
  ({ id: nextId++, at: '2026-12-02T10:00:00.000Z', actor: SAM, via: null, projectKey: 'SN', boardId: 3, cardKey, ...extra, ...payload }) as S.SchnipselEvent
const commented = (cardKey: string, body: string, extra: Partial<S.SchnipselEvent> = {}): S.SchnipselEvent =>
  event(
    cardKey,
    { type: 'comment.created', comment: { id: nextId, cardKey, body, author: SAM, via: null, createdAt: '', updatedAt: '' } } as Partial<S.SchnipselEvent>,
    extra
  )
const retitled = (cardKey: string, extra: Partial<S.SchnipselEvent> = {}): S.SchnipselEvent =>
  event(cardKey, { type: 'card.updated', changes: [{ field: 'title', from: 'a', to: 'b' }] } as Partial<S.SchnipselEvent>, extra)

/** A schnipsel tracker whose server only says who I am; its event log is filled by hand. */
function tracker(events: S.SchnipselEvent[]): SchnipselTracker {
  const me: S.Me = { ...ME, via: 'wusel' } as S.Me
  const fetch = (async () => new Response(JSON.stringify(me), { headers: { 'Content-Type': 'application/json' } })) as typeof globalThis.fetch
  const t = new SchnipselTracker({ id: 'sn', name: 'schnipsel', url: 'https://kanban.example', board: 3, prefixes: ['SN'], token: 't0k', fetch })
  t.log.add(events)
  return t
}

/** What main reports for these cards after a refresh: the tracker's own activity per changed card. */
async function report(t: SchnipselTracker, keys: string[]): Promise<Activity[]> {
  return (await Promise.all(keys.map((k) => t.activity(k, `Card ${k}`, SINCE)))).flat()
}

/** One board as its store holds it: unread events, the columns the board shows, folds, sub-task parents. */
interface Board {
  unread: Unread
  cols: Record<string, string[]>
  folds: Record<string, string>
  parents: Record<string, string>
}
const board = (cols: Record<string, string[]>, extra: Partial<Board> = {}): Board => ({ unread: {}, cols, folds: {}, parents: {}, ...extra })
/** The dots, as the store hands them to the cards. */
const dots = (b: Board): Record<string, boolean> => unreadCards(b.unread, (k) => b.parents[k])
/** The count, as the store computes it from the same dots. */
const count = (b: Board): number => unreadCount(b.cols, b.folds, dots(b))
const act = (key: string, kind: Activity['kind'] = 'comment'): Activity => ({ key, summary: key, who: 'Sam', kind, text: 'x', at: SINCE })

test("a ticket someone else changed counts; one I changed myself does not", async () => {
  const t = tracker([
    retitled('SN-1'),
    retitled('SN-2', { actor: ME, via: 'wusel' }),
    retitled('SN-3', { actor: ME, via: null }),
    // My own account through another token is an agent, so it is news.
    retitled('SN-4', { actor: ME, via: 'claude' })
  ])
  const b = board({ 'col:0': ['SN-1', 'SN-2', 'SN-3', 'SN-4'] })
  b.unread = addActivity(b.unread, await report(t, ['SN-1', 'SN-2', 'SN-3', 'SN-4']))
  assert.deepEqual(Object.keys(dots(b)).sort(), ['SN-1', 'SN-4'])
  assert.equal(count(b), 2)
})

test('comments count once per ticket, however many there are', async () => {
  const t = tracker([commented('SN-1', 'First'), commented('SN-1', 'Second'), commented('SN-2', 'Mine', { actor: ME, via: 'wusel' })])
  const b = board({ 'col:0': ['SN-1'], 'col:1': ['SN-2'] })
  b.unread = addActivity(b.unread, await report(t, ['SN-1', 'SN-2']))
  assert.equal(b.unread['SN-1'].length, 2)
  assert.equal(b.unread['SN-1'][0].kind, 'comment')
  assert.equal(count(b), 1)
  // A later refresh adds to the same ticket.
  b.unread = addActivity(b.unread, [act('SN-1', 'status')])
  assert.equal(count(b), 1)
})

test('opening a ticket clears its share; a sub-task marks and clears with its own events', () => {
  const b = board({ 'col:0': ['SN-1', 'SN-2'], 'col:1': ['SN-3'] }, { parents: { 'SN-9': 'SN-3' } })
  b.unread = addActivity(b.unread, [act('SN-1'), act('SN-2'), act('SN-9')])
  assert.equal(count(b), 3)
  assert.equal(dots(b)['SN-3'], true, 'a sub-task puts the dot on its parent card')
  b.unread = readTicket(b.unread, 'SN-1')
  assert.equal(count(b), 2)
  assert.equal(dots(b)['SN-1'], undefined)
  const same = b.unread
  assert.equal(readTicket(same, 'SN-1'), same, 'nothing to read: the same map, so React keeps its state')
  // Opening the parent leaves the sub-task's events; opening the sub-task clears the parent's dot.
  b.unread = readTicket(b.unread, 'SN-3')
  assert.equal(count(b), 2)
  b.unread = readTicket(b.unread, 'SN-9')
  assert.equal(count(b), 1)
})

test('only cards the board shows count: hidden backlog, folded done columns and tickets off the board do not', () => {
  const b = board({ 'col:0': ['SN-1'], 'col:1': ['SN-2'], 'col:2': ['SN-3'] }, { folds: { 'col:0': 'show', 'col:1': 'fade', 'col:2': 'closed' } })
  // SN-5 is in the backlog with the backlog switched off, SN-6 has left the board.
  b.unread = addActivity(b.unread, [act('SN-1'), act('SN-2'), act('SN-3'), act('SN-5'), act('SN-6')])
  assert.equal(count(b), 2)
  b.folds['col:2'] = 'open'
  b.cols['col:0'] = ['SN-1', 'SN-5']
  assert.equal(count(b), 4)
})

test('several boards: each counts its own tickets, a ticket on two boards counts on each', () => {
  const main = board({ 'col:0': ['SN-1', 'SN-2'], 'col:1': ['SN-7'] })
  const side = board({ 'col:0': ['SN-7', 'SN-8'] })
  // Main reports the activity per tracker; both boards hold SN-7, so both get its events.
  main.unread = addActivity(main.unread, [act('SN-1'), act('SN-2'), act('SN-7')])
  side.unread = addActivity(side.unread, [act('SN-7')])
  assert.equal(count(main), 3)
  assert.equal(count(side), 1)
  // Opening it on one board reads it there; the other board keeps its dot and its count.
  side.unread = readTicket(side.unread, 'SN-7')
  assert.equal(count(side), 0)
  assert.equal(count(main), 3)
})

test('the switch off: no badge on any board, the count itself stays', () => {
  const b = board({ 'col:0': ['SN-1', 'SN-2'] })
  b.unread = addActivity(b.unread, [act('SN-1'), act('SN-2')])
  assert.equal(boardBadge(count(b), true), 2)
  assert.equal(boardBadge(count(b), false), 0)
  assert.equal(count(b), 2)
  assert.equal(boardBadge(0, true), 0)
})

test('a ticket keeps its last 20 events', () => {
  let u: Unread = {}
  for (let i = 0; i < 25; i++) u = addActivity(u, [{ ...act('SN-1'), text: String(i) }])
  assert.equal(u['SN-1'].length, 20)
  assert.equal(u['SN-1'][0].text, '5')
})
