// Live cursors on a schnipsel board, in schnipsel's own format (v0.3.2, server/live.ts and
// web/src/board/Cursors.tsx), so wusel and the web client see each other.
//
// A position is anchored to what the pointer is over: a card (its key and fractions of its box) or a
// column (fraction of its width, pixels down its scrolling well from the well's scroll top). Columns
// scroll on their own and widths, folding and filters differ per screen, so board pixels would land
// elsewhere. No DOM in here: the renderer measures, these functions decide, node --test runs them.

/** Over a card: its key and the offset in fractions of its box. Over a column: its id, x as a fraction of its width, y in px. */
export type CursorAt = { card: string; x: number; y: number } | { col: number; x: number; y: number }

/** What the pointer drags (a card by key, a list by column id) and the pointer's offset inside it, in px. */
export type CursorDrag = { card: string; dx: number; dy: number } | { col: number; dx: number; dy: number }

/** One position as a client sends it. `at: null` takes the pointer off the others' screens. `ts` is the sender's clock in ms. */
export interface CursorFrame {
  at: CursorAt | null
  drag: CursorDrag | null
  ts: number
}

/** A pointer of someone else on the board, as the server relays it. `sid` names the sending connection. */
export interface CursorMessage {
  t: 'cursor'
  boardId: number
  sid: number
  person: { id: number; username: string; name: string; avatarUrl: string | null }
  at: CursorAt | null
  drag: CursorDrag | null
  ts: number
}

/** How often the pointer is sent at most (the server drops past 30 a second). */
export const TICK_MS = 50
/** A still pointer is sent again this often, so the others know it is still there. */
export const KEEPALIVE_MS = 1500
/** After this long without moving, the pointer is taken off the others' screens. */
export const IDLE_MS = 60_000
/** A pointer not heard from for this long is hidden. */
export const STALE_MS = 5000
/** Positions play this far behind the sender, so there is a next one to move towards. */
export const DELAY_MS = 100
/** The column header above the well, for a folded list that has no well (wusel's and schnipsel's are both 36 px). */
export const HEADER_PX = 36
/** A pointer farther than this from every column is off the board. */
const NEAR_PX = 40

const KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,8}$/
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const round = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const id = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const key = (v: unknown): v is string => typeof v === 'string' && KEY.test(v)

/**
 * A frame inside the limits schnipsel's server takes (`parseClientMessage`): x in -1..2, a card's y in -1..2, a column's
 * y in -500..20000 px, a drag offset in 0..2000 px. A frame without a position carries no drag.
 */
export function cursorFrame(at: CursorAt | null, drag: CursorDrag | null, ts: number): CursorFrame {
  const a: CursorAt | null =
    at === null
      ? null
      : 'card' in at
        ? { card: at.card, x: round(clamp(at.x, -1, 2), 3), y: round(clamp(at.y, -1, 2), 3) }
        : { col: at.col, x: round(clamp(at.x, -1, 2), 3), y: Math.round(clamp(at.y, -500, 20_000)) }
  const d: CursorDrag | null =
    a === null || drag === null
      ? null
      : 'card' in drag
        ? { card: drag.card, dx: Math.round(clamp(drag.dx, 0, 2000)), dy: Math.round(clamp(drag.dy, 0, 2000)) }
        : { col: drag.col, dx: Math.round(clamp(drag.dx, 0, 2000)), dy: Math.round(clamp(drag.dy, 0, 2000)) }
  return { at: a, drag: d, ts: Math.round(Math.max(0, ts)) }
}

function readAt(a: unknown): CursorAt | null | undefined {
  if (a === null) return null
  if (!a || typeof a !== 'object') return undefined
  const o = a as Record<string, unknown>
  if ('card' in o === 'col' in o || !num(o.x) || !num(o.y)) return undefined
  if ('card' in o) return key(o.card) ? { card: o.card, x: o.x, y: o.y } : undefined
  return id(o.col) ? { col: o.col, x: o.x, y: o.y } : undefined
}

function readDrag(d: unknown): CursorDrag | null | undefined {
  if (d == null) return null
  if (typeof d !== 'object') return undefined
  const o = d as Record<string, unknown>
  if ('card' in o === 'col' in o || !num(o.dx) || !num(o.dy)) return undefined
  if ('card' in o) return key(o.card) ? { card: o.card, dx: o.dx, dy: o.dy } : undefined
  return id(o.col) ? { col: o.col, dx: o.dx, dy: o.dy } : undefined
}

/** A frame from the renderer, checked and clamped, or null when it is not one. */
export function readFrame(raw: unknown): CursorFrame | null {
  if (!raw || typeof raw !== 'object') return null
  const f = raw as Record<string, unknown>
  const at = readAt(f.at)
  const drag = readDrag(f.drag)
  if (at === undefined || drag === undefined || !num(f.ts)) return null
  return cursorFrame(at, drag, f.ts)
}

/** A relayed `cursor` message read into a fresh object of known fields, or null when it is not one. */
export function readCursorMessage(raw: unknown): CursorMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const p = m.person as Record<string, unknown> | null
  if (m.t !== 'cursor' || !id(m.boardId) || !id(m.sid) || !num(m.ts) || !p || typeof p !== 'object') return null
  if (!id(p.id) || typeof p.username !== 'string' || typeof p.name !== 'string') return null
  const at = readAt(m.at)
  const drag = readDrag(m.drag)
  if (at === undefined || drag === undefined) return null
  const person = { id: p.id, username: p.username, name: p.name, avatarUrl: typeof p.avatarUrl === 'string' ? p.avatarUrl : null }
  return { t: 'cursor', boardId: m.boardId, sid: m.sid, person, at, drag, ts: m.ts }
}

// --- where a pointer is ------------------------------------------------------------------------------------

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

/** A column on this screen, measured by the renderer. Cards are asked for only when the pointer is over the well. */
export interface ColumnBox {
  col: number
  rect: Rect
  /** The scrolling well under the header; a folded column has none. */
  well: { rect: Rect; scrollTop: number } | null
  cards: () => { key: string; rect: Rect }[]
}

/**
 * What the pointer at (x, y) is over, or null when it is off the board. While dragging, the sender's lists make room
 * for the card and differ from everyone else's, so the pointer goes by column only.
 */
export function anchorAt(x: number, y: number, board: Rect, columns: ColumnBox[], dragging: boolean): CursorAt | null {
  if (x < board.left || x > board.right || y < board.top || y > board.bottom) return null
  let best: { c: ColumnBox; d: number } | null = null
  for (const c of columns) {
    const d = x < c.rect.left ? c.rect.left - x : x > c.rect.right ? x - c.rect.right : 0
    if (!best || d < best.d) best = { c, d }
  }
  if (!best || best.d > NEAR_PX || !best.c.rect.width) return null
  const { c } = best
  if (c.well && !dragging && y >= c.well.rect.top && y <= c.well.rect.bottom) {
    for (const k of c.cards()) {
      const r = k.rect
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && r.width && r.height)
        return { card: k.key, x: round((x - r.left) / r.width, 3), y: round((y - r.top) / r.height, 3) }
    }
  }
  const top = c.well ? c.well.rect.top - c.well.scrollTop : c.rect.top + HEADER_PX
  return { col: c.col, x: round(clamp((x - c.rect.left) / c.rect.width, -1, 2), 3), y: Math.round(y - top) }
}

/** What `resolveAt` needs from this screen: a card's box, a column's box and its well. */
export interface Lookup {
  card(key: string): Rect | null
  column(col: number): { rect: Rect; well: { rect: Rect; scrollTop: number } | null } | null
}

/** Where an anchor is on this screen, in client pixels, or null when it is not shown here. */
export function resolveAt(at: CursorAt, look: Lookup): { x: number; y: number } | null {
  if ('card' in at) {
    const r = look.card(at.card)
    if (!r || !r.width) return null
    return { x: r.left + at.x * r.width, y: r.top + at.y * r.height }
  }
  const c = look.column(at.col)
  if (!c || !c.rect.width) return null
  const top = c.well ? c.well.rect.top - c.well.scrollTop : c.rect.top + HEADER_PX
  return { x: c.rect.left + at.x * c.rect.width, y: clamp(top + at.y, c.rect.top, c.rect.bottom) }
}

// --- playing a pointer's track -----------------------------------------------------------------------------

export interface Track {
  samples: { ts: number; at: CursorAt }[]
  /** Local time minus the sender's clock, as low as it was seen: the fastest frame's delay. */
  offset: number
  heard: number
}

/** Add a position to a pointer's track; returns the track (a new one when the sender's clock started again). */
export function addSample(t: Track | undefined, at: CursorAt, ts: number, now: number): Track {
  // A smaller timestamp means the sender reloaded: its clock started again.
  if (t && t.samples.length && ts < t.samples[t.samples.length - 1].ts) t = undefined
  const est = now - ts
  const track = t ?? { samples: [], offset: est, heard: now }
  // Follow a faster path at once and a slower one gradually, so one late frame does not hold every pointer back.
  track.offset = est < track.offset ? est : track.offset + (est - track.offset) * 0.02
  track.heard = now
  track.samples.push({ ts, at })
  // The frame loop trims as it plays, but it pauses in a background window.
  if (track.samples.length > 40) track.samples.splice(0, track.samples.length - 40)
  return track
}

/** The two positions around the moment to show now (DELAY_MS behind the sender) and how far between them. */
export function playAt(t: Track, now: number): { a: CursorAt; b: CursorAt | null; f: number } | null {
  const play = now - t.offset - DELAY_MS
  while (t.samples.length > 2 && t.samples[1].ts <= play) t.samples.shift()
  const [a, b] = t.samples
  if (!a) return null
  if (!b || play <= a.ts) return { a: a.at, b: null, f: 0 }
  return { a: a.at, b: b.at, f: clamp((play - a.ts) / (b.ts - a.ts || 1), 0, 1) }
}

export const sameDrag = (a: CursorDrag | null, b: CursorDrag | null): boolean =>
  a === b || (!!a && !!b && ('card' in a ? 'card' in b && a.card === b.card : 'col' in b && a.col === b.col))

const HUES = [28, 42, 160, 200, 225, 265, 300, 340]

/** A person's colour from their username, the same hue schnipsel's web client gives them. */
export function cursorColor(username: string): string {
  let h = 0
  for (const ch of username) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `oklch(0.64 0.15 ${HUES[h % HUES.length]})`
}
