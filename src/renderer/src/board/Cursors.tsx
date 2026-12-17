// The other people's pointers on a QUEST board, a ghost of what they drag, and this window's pointer to them.
// The format and the anchoring are QUEST's (shared/cursors.mts), so a browser on the same board sees Atlas ADE's
// pointer and the other way round.
//
// Nothing here goes through the board's store. Positions arrive into refs and a frame loop moves the pointers by
// style; React renders this layer only when someone appears, leaves, or starts or stops a drag.
import { usePref } from '@/lib/prefs'
import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import type { Column, Issue } from '../../../../shared/board'
import {
  addSample,
  anchorAt,
  cursorColor,
  cursorFrame,
  IDLE_MS,
  KEEPALIVE_MS,
  playAt,
  resolveAt,
  sameDrag,
  STALE_MS,
  TICK_MS,
  type ColumnBox,
  type CursorDrag,
  type CursorMessage,
  type Lookup,
  type Rect,
  type Track
} from '../../../../shared/cursors.mts'
import { CardView } from './Card'
import { StatusIcon, statusLook } from './icons'

// --- sending ---------------------------------------------------------------------------------------------

let drag: CursorDrag | null = null
const flushes = new Set<(ended: boolean) => void>()

/** The board reports a drag here; the next frame to the others carries it. */
export function setCursorDrag(d: CursorDrag | null): void {
  const ended = drag !== null && d === null
  drag = d
  for (const f of flushes) f(ended)
}

/**
 * A card drag started: the others see the card held where it was grabbed. dnd-kit measures the dragged node only after
 * onDragStart, so the box comes from the DOM. A keyboard lift has no pointer to show.
 */
export function reportCardDrag(root: HTMLElement | null, key: string, ev: Event | null): void {
  const box = root?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.getBoundingClientRect()
  if (!box || !ev || !('clientX' in ev)) return
  const p = ev as PointerEvent
  setCursorDrag({ card: key, dx: Math.max(0, p.clientX - box.left), dy: Math.max(0, p.clientY - box.top) })
}

/** How many mounted boards show each tracker; main joins the board's pointers while any does. */
const showing = new Map<string, number>()
function show(tracker: string, on: boolean): void {
  const n = (showing.get(tracker) ?? 0) + (on ? 1 : -1)
  showing.set(tracker, Math.max(0, n))
  if (on ? n === 1 : n === 0) window.board.cursorShow(tracker, on)
}

/**
 * An element's box without the translations on it and its ancestors up to `root`. During a drag dnd-kit moves things
 * on this screen only; the others still see them in place.
 */
function settled(el: HTMLElement, root: HTMLElement): Rect {
  const r = el.getBoundingClientRect()
  let dx = 0
  let dy = 0
  for (let n: HTMLElement | null = el; n && n !== root; n = n.parentElement) {
    const t = getComputedStyle(n).transform
    if (t && t !== 'none') {
      const m = new DOMMatrixReadOnly(t)
      dx += m.m41
      dy += m.m42
    }
  }
  return { left: r.left - dx, top: r.top - dy, right: r.right - dx, bottom: r.bottom - dy, width: r.width, height: r.height }
}

function measure(root: HTMLElement, dragging: boolean): ColumnBox[] {
  return [...root.querySelectorAll<HTMLElement>('[data-col]')].map((el) => {
    const w = el.querySelector<HTMLElement>('[data-well]')
    return {
      col: Number(el.dataset.col),
      rect: dragging ? settled(el, root) : el.getBoundingClientRect(),
      well: w ? { rect: dragging ? settled(w, root) : w.getBoundingClientRect(), scrollTop: w.scrollTop } : null,
      cards: () => (w ? [...w.querySelectorAll<HTMLElement>('[data-key]')].map((c) => ({ key: c.dataset.key!, rect: c.getBoundingClientRect() })) : [])
    }
  })
}

/**
 * Sends this window's pointer on the board about 20 times a second while it moves. It goes off the others' screens
 * when it leaves the board or the window, when the window loses focus or is hidden, and when the board is not shown.
 */
export function useCursorSender(tracker: string, root: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    show(tracker, true)
    let px: number | null = null
    let py = 0
    // Whether the pointer is on the board itself, not on a dialog or menu above it.
    let over = false
    // Starts true: a window that never got a focus event (a test display) still counts until it blurs.
    let focused = true
    let moved = 0
    let lastSent = 0
    let last = ''
    let shown = false

    const tick = (force = false): void => {
      const now = performance.now()
      const el = root.current
      const idle = now - moved > IDLE_MS && !drag
      // While dragging, the pointer is over dnd-kit's overlay, which is outside the board element.
      const off = px === null || idle || !focused || document.hidden || !el || !el.getClientRects().length || (!over && !drag)
      const at = off ? null : anchorAt(px!, py, el!.getBoundingClientRect(), measure(el!, drag !== null), drag !== null)
      if (!at && !shown) return
      const frame = cursorFrame(at, drag, Math.round(now))
      const msg = JSON.stringify([frame.at, frame.drag])
      if (!force && msg === last && now - lastSent < KEEPALIVE_MS) return
      last = msg
      lastSent = now
      shown = at !== null
      window.board.cursorSend(tracker, frame)
    }
    const onMove = (e: PointerEvent): void => {
      px = e.clientX
      py = e.clientY
      over = !!root.current && e.target instanceof Node && root.current.contains(e.target)
      moved = performance.now()
    }
    // A press focuses the window; hovering an unfocused window does not count.
    const onDown = (e: PointerEvent): void => {
      onMove(e)
      focused = true
    }
    const onOut = (e: PointerEvent): void => {
      // relatedTarget is null when the pointer leaves the window.
      if (e.relatedTarget) return
      px = null
      tick(true)
    }
    const onBlur = (): void => {
      focused = false
      tick(true)
    }
    const onFocus = (): void => {
      focused = true
    }
    const onVisible = (): void => tick(true)
    const flush = (ended: boolean): void => {
      // The last move went to dnd-kit's overlay, outside the board; the drop was on the board.
      if (ended) over = true
      tick(true)
    }
    const timer = setInterval(tick, TICK_MS)
    flushes.add(flush)
    window.addEventListener('pointermove', onMove, { capture: true, passive: true })
    window.addEventListener('pointerdown', onDown, { capture: true, passive: true })
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    document.addEventListener('pointerout', onOut)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      flushes.delete(flush)
      if (!flushes.size) drag = null
      window.removeEventListener('pointermove', onMove, { capture: true })
      window.removeEventListener('pointerdown', onDown, { capture: true })
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('pointerout', onOut)
      document.removeEventListener('visibilitychange', onVisible)
      if (shown) window.board.cursorSend(tracker, cursorFrame(null, null, Math.round(performance.now())))
      show(tracker, false)
    }
  }, [tracker, root, enabled])
}

// --- showing ---------------------------------------------------------------------------------------------

interface Peer {
  sid: number
  name: string
  username: string
  drag: CursorDrag | null
}

function lookupIn(root: HTMLElement): Lookup {
  return {
    card: (key) => {
      const el = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
      return el ? el.getBoundingClientRect() : null
    },
    column: (col) => {
      const el = root.querySelector<HTMLElement>(`[data-col="${col}"]`)
      if (!el) return null
      const w = el.querySelector<HTMLElement>('[data-well]')
      return { rect: el.getBoundingClientRect(), well: w ? { rect: w.getBoundingClientRect(), scrollTop: w.scrollTop } : null }
    }
  }
}

/**
 * The layer with the others' pointers. It sits over the board pane (its parent is `relative`) and takes no pointer
 * events. `root` is the board's scrolling area with the columns.
 */
export const Cursors = memo(function Cursors({
  tracker,
  root,
  issues,
  columns,
  progress
}: {
  tracker: string
  root: RefObject<HTMLElement | null>
  issues: Record<string, Issue>
  columns: Column[]
  progress: Record<string, { done: number; total: number }>
}) {
  const [peers, setPeers] = useState<Peer[]>([])
  const tracks = useRef(new Map<number, Track>())
  const els = useRef(new Map<number, HTMLDivElement>())
  const layer = useRef<HTMLDivElement>(null)
  const zen = usePref('zen')

  useEffect(() => {
    const map = tracks.current
    let frame = 0
    const drop = (sid: number): void => {
      map.delete(sid)
      setPeers((ps) => ps.filter((p) => p.sid !== sid))
    }

    const draw = (): void => {
      frame = 0
      const now = performance.now()
      const host = layer.current
      const board = root.current
      if (!host || !board) return
      const origin = host.getBoundingClientRect()
      const look = lookupIn(board)
      for (const [sid, t] of map) {
        if (now - t.heard > STALE_MS) {
          drop(sid)
          continue
        }
        const el = els.current.get(sid)
        if (!el) continue
        const play = playAt(t, now)
        let p = play ? resolveAt(play.a, look) : null
        if (play?.b) {
          const q = resolveAt(play.b, look)
          if (p && q) p = { x: p.x + (q.x - p.x) * play.f, y: p.y + (q.y - p.y) * play.f }
          else p ??= q
        }
        if (!p) {
          el.style.opacity = '0'
          continue
        }
        el.style.opacity = '1'
        el.style.transform = `translate3d(${p.x - origin.left}px, ${p.y - origin.top}px, 0)`
      }
      if (map.size) frame = requestAnimationFrame(draw)
    }
    const wake = (): void => {
      if (!frame) frame = requestAnimationFrame(draw)
    }

    const off = window.board.onCursor((id, m: CursorMessage | null) => {
      if (id !== tracker) return
      if (m === null) {
        // The connection dropped and took every pointer with it; the others send theirs again after the reconnect.
        map.clear()
        setPeers([])
        return
      }
      if (m.at === null) return drop(m.sid)
      map.set(m.sid, addSample(map.get(m.sid), m.at, m.ts, performance.now()))
      setPeers((ps) => {
        const i = ps.findIndex((p) => p.sid === m.sid)
        if (i >= 0 && sameDrag(ps[i].drag, m.drag)) return ps
        const peer: Peer = { sid: m.sid, name: m.person.name || m.person.username, username: m.person.username, drag: m.drag }
        return i >= 0 ? ps.map((p, j) => (j === i ? peer : p)) : [...ps, peer]
      })
      wake()
    })
    return () => {
      off()
      if (frame) cancelAnimationFrame(frame)
      map.clear()
      setPeers([])
    }
  }, [tracker, root])

  // Zen: the others' pointers glide over the board on their own, so they are not drawn (and with no layer the
  // frame loop stops after one frame).
  if (zen) return null
  return (
    <div ref={layer} aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {peers.map((p) => (
        <div
          key={p.sid}
          ref={(el) => {
            if (el) els.current.set(p.sid, el)
            else els.current.delete(p.sid)
          }}
          data-peer={p.name}
          className="absolute top-0 left-0 opacity-0 transition-opacity duration-150 will-change-transform"
        >
          {p.drag && <Ghost drag={p.drag} issues={issues} columns={columns} progress={progress} root={root} />}
          <Pointer name={p.name} color={cursorColor(p.username)} />
        </div>
      ))}
    </div>
  )
})

function Pointer({ name, color }: { name: string; color: string }) {
  return (
    <div className="relative">
      <svg width="16" height="18" viewBox="0 0 16 18" className="drop-shadow-[0_1px_1.5px_rgb(0_0_0/0.25)]">
        <path
          d="M1.5 1.5 L1.5 14.5 L5.2 11.1 L7.8 16.6 L10.3 15.4 L7.7 10 L12.8 9.6 Z"
          fill={color}
          stroke="white"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className="absolute top-[15px] left-[11px] rounded-full px-1.5 py-px text-[11px] leading-[16px] font-medium whitespace-nowrap text-white shadow-sm"
        style={{ background: color }}
      >
        {name}
      </span>
    </div>
  )
}

/** A see-through copy of what the other person drags, held where they hold it. */
function Ghost({
  drag,
  issues,
  columns,
  progress,
  root
}: {
  drag: CursorDrag
  issues: Record<string, Issue>
  columns: Column[]
  progress: Record<string, { done: number; total: number }>
  root: RefObject<HTMLElement | null>
}) {
  if ('card' in drag) {
    const issue = issues[drag.card]
    if (!issue) return null
    const width = root.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(drag.card)}"]`)?.offsetWidth || 240
    return (
      <div className="absolute opacity-55" style={{ width, left: -drag.dx, top: -drag.dy }}>
        <CardView issue={issue} lifted progress={progress[issue.key]} />
      </div>
    )
  }
  // A list moves as its header, as on the sender's screen. Atlas ADE does not reorder lists, but shows it when others do.
  const col = columns.find((c) => c.statusIds[0] === String(drag.col))
  if (!col) return null
  const ids = new Set(col.statusIds)
  let count = 0
  for (const k in issues) if (ids.has(issues[k].statusId)) count++
  return (
    <div
      className="absolute flex h-10 w-[240px] items-center gap-2 rounded-xl border border-line-strong bg-surface px-3 opacity-55 shadow-[var(--shadow-lift)]"
      style={{ left: -drag.dx, top: -drag.dy }}
    >
      <StatusIcon look={statusLook(col.name, col.category)} />
      <span className="truncate text-[13px] font-semibold text-fg">{col.name}</span>
      <span className="text-[12px] tabular-nums text-fg-3">{count}</span>
    </div>
  )
}
