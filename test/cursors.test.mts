// Live cursors in schnipsel's format: frames inside the server's limits, anchors to cards and columns and back,
// the played track, and the frames the schnipsel tracker puts on its socket.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import {
  addSample,
  anchorAt,
  cursorColor,
  cursorFrame,
  DELAY_MS,
  HEADER_PX,
  playAt,
  readCursorMessage,
  readFrame,
  resolveAt,
  type ColumnBox,
  type CursorMessage,
  type Lookup,
  type Rect
} from '../shared/cursors.mts'
import type * as S from '../src/main/schnipsel/api.mts'
import type { SocketLike } from '../src/main/schnipsel/events.mts'
import { SchnipselTracker } from '../src/main/schnipsel/tracker.mts'

const rect = (left: number, top: number, width: number, height: number): Rect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height
})

test('a frame stays inside the limits the server takes', () => {
  assert.deepEqual(cursorFrame({ card: 'SN-1', x: 0.123456, y: 3 }, { card: 'SN-1', dx: 12.6, dy: -4 }, 1000.4), {
    at: { card: 'SN-1', x: 0.123, y: 2 },
    drag: { card: 'SN-1', dx: 13, dy: 0 },
    ts: 1000
  })
  assert.deepEqual(cursorFrame({ col: 7, x: -5, y: 99_999.7 }, { col: 7, dx: 5000, dy: 3 }, 5), {
    at: { col: 7, x: -1, y: 20_000 },
    drag: { col: 7, dx: 2000, dy: 3 },
    ts: 5
  })
  assert.deepEqual(cursorFrame(null, { card: 'SN-1', dx: 1, dy: 1 }, 9), { at: null, drag: null, ts: 9 }, 'no position, no drag')
})

test('a frame from the renderer is checked before it goes out', () => {
  assert.deepEqual(readFrame({ at: { col: 2, x: 0.5, y: 40 }, drag: null, ts: 10, extra: 1 }), { at: { col: 2, x: 0.5, y: 40 }, drag: null, ts: 10 })
  assert.equal(readFrame({ at: { card: 'SN-1', col: 2, x: 0, y: 0 }, drag: null, ts: 1 }), null, 'card or column, not both')
  assert.equal(readFrame({ at: { card: 'not a key', x: 0, y: 0 }, drag: null, ts: 1 }), null)
  assert.equal(readFrame({ at: { col: 0, x: 0, y: 0 }, drag: null, ts: 1 }), null, 'column ids are positive')
  assert.equal(readFrame({ at: { col: 2, x: Number.NaN, y: 0 }, drag: null, ts: 1 }), null)
  assert.equal(readFrame({ at: null, drag: null }), null, 'needs a time')
  assert.equal(readFrame('cursor'), null)
})

const relayed: CursorMessage = {
  t: 'cursor',
  boardId: 3,
  sid: 9,
  person: { id: 2, username: 'jonas', name: 'Jonas', avatarUrl: null },
  at: { card: 'SN-4', x: 0.2, y: 0.5 },
  drag: { card: 'SN-4', dx: 30, dy: 12 },
  ts: 1234
}

test('a relayed pointer is read into known fields only', () => {
  assert.deepEqual(readCursorMessage({ ...relayed, person: { ...relayed.person, email: 'x' }, extra: true }), relayed)
  assert.deepEqual(readCursorMessage({ ...relayed, at: null, drag: null, ts: 0 }), { ...relayed, at: null, drag: null, ts: 0 })
  assert.equal(readCursorMessage({ ...relayed, t: 'event' }), null)
  assert.equal(readCursorMessage({ ...relayed, at: { col: 'x', x: 0, y: 0 } }), null)
  assert.equal(readCursorMessage({ ...relayed, person: null }), null)
})

/** Two columns side by side: "To do" (id 10) with a scrolled well and two cards, "Done" (id 12) folded. */
function board(scrollTop = 0): { box: Rect; columns: ColumnBox[]; look: Lookup } {
  const cards = [
    { key: 'SN-1', rect: rect(108, 150 - scrollTop, 184, 80) },
    { key: 'SN-2', rect: rect(108, 236 - scrollTop, 184, 80) }
  ]
  const todo = { col: 10, rect: rect(100, 100, 200, 600), well: { rect: rect(100, 136, 200, 564), scrollTop }, cards: () => cards }
  const done = { col: 12, rect: rect(308, 100, 40, 600), well: null, cards: () => [] }
  const columns: ColumnBox[] = [todo, done]
  const look: Lookup = {
    card: (k) => cards.find((c) => c.key === k)?.rect ?? null,
    column: (c) => columns.find((x) => x.col === c) ?? null
  }
  return { box: rect(90, 90, 400, 620), columns, look }
}

test('the pointer is anchored to the card under it, else to the nearest column', () => {
  const { box, columns } = board()
  assert.deepEqual(anchorAt(154, 170, box, columns, false), { card: 'SN-1', x: 0.25, y: 0.25 })
  // Between the cards: the column, y counted from the top of the well's content.
  assert.deepEqual(anchorAt(200, 233, box, columns, false), { col: 10, x: 0.5, y: 97 })
  // In the gap between the columns: the nearer one, x past its edge.
  assert.deepEqual(anchorAt(303, 400, box, columns, false), { col: 10, x: 1.015, y: 264 })
  // A folded column has no well: y counts from below its header.
  assert.deepEqual(anchorAt(328, 300, box, columns, false), { col: 12, x: 0.5, y: 300 - 100 - HEADER_PX })
  // The header above the well is the column too, at a negative y.
  assert.deepEqual(anchorAt(200, 120, box, columns, false), { col: 10, x: 0.5, y: -16 })
  assert.equal(anchorAt(480, 300, box, columns, false), null, 'more than 40 px from every column')
  assert.equal(anchorAt(50, 300, box, columns, false), null, 'off the board')
})

test('while dragging the pointer goes by column only', () => {
  const { box, columns } = board()
  assert.deepEqual(anchorAt(154, 170, box, columns, true), { col: 10, x: 0.27, y: 34 })
})

test('a scrolled well moves the anchor with its content', () => {
  const { box, columns } = board(100)
  // The same spot of the screen is 100 px further down the well's content.
  assert.deepEqual(anchorAt(200, 233, box, columns, false), { col: 10, x: 0.5, y: 197 })
})

test('an anchor lands on the same spot of the content on another screen', () => {
  const mine = board(0)
  const theirs = board(60)
  for (const [x, y] of [
    [154, 170],
    [200, 233],
    [328, 300],
    [303, 400]
  ]) {
    const at = anchorAt(x, y, mine.box, mine.columns, false)!
    const back = resolveAt(at, mine.look)!
    assert.ok(Math.abs(back.x - x) < 0.5 && Math.abs(back.y - y) < 0.5, `round trip of ${x},${y}`)
    const there = resolveAt(at, theirs.look)!
    // On a well scrolled 60 px further, a card and a spot in the well's content sit 60 px higher.
    if (x < 300) assert.ok(Math.abs(there.y - (y - 60)) < 0.5, `scrolled ${x},${y}`)
  }
  assert.equal(resolveAt({ card: 'SN-99', x: 0, y: 0 }, mine.look), null, 'a card not on this board')
  assert.equal(resolveAt({ col: 99, x: 0, y: 0 }, mine.look), null)
  assert.deepEqual(resolveAt({ col: 10, x: 0, y: 9999 }, mine.look), { x: 100, y: 700 }, 'kept inside the column')
})

test('a track plays the sender’s positions a little late, in between', () => {
  const at = (y: number) => ({ col: 1, x: 0, y })
  // The sender's clock is 1000 ms behind ours.
  let t = addSample(undefined, at(0), 0, 1000)
  t = addSample(t, at(100), 50, 1050)
  assert.deepEqual(playAt(t, 1000 + DELAY_MS + 25), { a: at(0), b: at(100), f: 0.5 })
  assert.deepEqual(playAt(t, 1000), { a: at(0), b: null, f: 0 }, 'before the first position, the first')
  const later = playAt(t, 5000)!
  assert.equal(later.f, 1)
  // The sender reloaded: its clock starts again and the old track goes.
  const fresh = addSample(t, at(5), 3, 6000)
  assert.notEqual(fresh, t)
  assert.equal(fresh.samples.length, 1)
})

test('a person has the colour the web client gives them', () => {
  // schnipsel's hue(): h = h * 31 + code, over [28, 42, 160, 200, 225, 265, 300, 340].
  let h = 0
  for (const ch of 'mara') h = (h * 31 + ch.charCodeAt(0)) >>> 0
  assert.equal(cursorColor('mara'), `oklch(0.64 0.15 ${[28, 42, 160, 200, 225, 265, 300, 340][h % 8]})`)
})

// --- the tracker's socket ---

class FakeSocket extends EventEmitter implements SocketLike {
  sent: unknown[] = []
  closed = false
  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }
  close(): void {
    this.terminate()
  }
  terminate(): void {
    if (this.closed) return
    this.closed = true
    this.emit('close', 1006)
  }
  say(m: unknown): void {
    this.emit('message', Buffer.from(JSON.stringify(m)))
  }
}

const me: S.Me = { id: 1, username: 'mara', name: 'Mara', email: null, avatarUrl: null, via: 'wusel' }
const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))

test('the schnipsel tracker joins the board it shows and relays pointers both ways', async () => {
  const sockets: FakeSocket[] = []
  const t = new SchnipselTracker({
    id: 'sn',
    name: 'schnipsel',
    url: 'https://kanban.example',
    board: 3,
    prefixes: ['SN'],
    token: 't',
    connect: () => {
      const s = new FakeSocket()
      sockets.push(s)
      return s
    }
  })
  assert.equal(t.capabilities.cursors, true)
  const got: (CursorMessage | null)[] = []
  t.cursors.listen((m) => got.push(m))
  // Reconnect at once (LiveFeed's first wait is 1 s).
  const stop = t.watch(() => {})
  t.cursors.show(true)
  t.cursors.send({ at: { col: 10, x: 0.5, y: 40 }, drag: null, ts: 1 })
  assert.deepEqual(sockets[0].sent, [], 'nothing goes out before hello')

  sockets[0].say({ t: 'hello', me, lastEventId: 0 })
  t.cursors.send({ at: { card: 'SN-1', x: 0.25, y: 0.5 }, drag: { card: 'SN-1', dx: 10, dy: 8 }, ts: 50 })
  assert.deepEqual(sockets[0].sent, [
    { t: 'join', boardId: 3 },
    { t: 'cursor', at: { card: 'SN-1', x: 0.25, y: 0.5 }, drag: { card: 'SN-1', dx: 10, dy: 8 }, ts: 50 }
  ])

  sockets[0].say(relayed)
  sockets[0].say({ ...relayed, boardId: 4 })
  sockets[0].say({ ...relayed, at: { card: 'nope', x: 0, y: 0 } })
  assert.deepEqual(got, [relayed], 'only valid pointers of this board')

  // The connection drops: the others' pointers go, and the next hello joins again.
  sockets[0].terminate()
  assert.deepEqual(got.at(-1), null)
  await tick(1100)
  assert.equal(sockets.length, 2)
  sockets[1].say({ t: 'hello', me, lastEventId: 0 })
  assert.deepEqual(sockets[1].sent, [{ t: 'join', boardId: 3 }])

  // No window shows the board: leave it, and send nothing more.
  t.cursors.show(false)
  t.cursors.send({ at: { col: 10, x: 0.5, y: 40 }, drag: null, ts: 99 })
  assert.deepEqual(sockets[1].sent, [{ t: 'join', boardId: 3 }, { t: 'join', boardId: null }])
  stop()
})

test('a tracker that has not been shown never joins', () => {
  const sockets: FakeSocket[] = []
  const t = new SchnipselTracker({
    id: 'sn',
    name: 'schnipsel',
    url: 'https://kanban.example',
    board: 3,
    prefixes: ['SN'],
    token: 't',
    connect: () => {
      const s = new FakeSocket()
      sockets.push(s)
      return s
    }
  })
  const stop = t.watch(() => {})
  sockets[0].say({ t: 'hello', me, lastEventId: 0 })
  t.cursors.send({ at: { col: 10, x: 0.5, y: 40 }, drag: null, ts: 1 })
  assert.deepEqual(sockets[0].sent, [])
  stop()
})
