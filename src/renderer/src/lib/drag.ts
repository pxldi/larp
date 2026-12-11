// Dragging tabs and sessions between panes, with the pointer instead of HTML5 drag and drop: a pill
// follows the cursor, and the target (a pane's side, its middle, or a spot in its tab bar) is known on
// every move, so the preview can glide from one to the next.
import { useSyncExternalStore } from 'react'
import type { Side } from './layout'

export interface DragItem {
  /** Session id or a board tab (@board …). */
  id: string
  /** Pane it is dragged out of; null from the sidebar. */
  from: string | null
  label: string
  /** Dot colour (status); null for board tabs. */
  color: string | null
  /** A session row from the sidebar: it can also go onto a project's header there. */
  row?: boolean
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export type Target =
  | { pane: string; kind: 'zone'; zone: Side | 'center'; box: Box }
  /** Into the tab bar before tab `index`; `x` is where the insertion mark goes. */
  | { pane: string; kind: 'tab'; index: number; x: number; box: Box }
  /** Onto a project's header in the sidebar: the session goes in that project (null: in none, "Other"). */
  | { pane?: undefined; kind: 'project'; project: string | null; box: Box }
  /** Onto a topic group's header in a project: the session goes in that group (and that project). */
  | { pane?: undefined; kind: 'group'; project: string; group: string; box: Box }

export interface DragState {
  item: DragItem
  x: number
  y: number
  target: Target | null
}

let state: DragState | null = null
const subs = new Set<() => void>()
const emit = (s: DragState | null): void => {
  state = s
  for (const f of subs) f()
}
let onDrop: (item: DragItem, target: Target) => void = () => {}
/** The last drop, for the pill's landing (DragLayer). */
let landed: { item: DragItem; target: Target; at: number } | null = null

/** What was dropped where, if the drag that just ended was a drop (not cancelled, not outside a target). */
export function lastDrop(): { item: DragItem; target: Target } | null {
  return landed && performance.now() - landed.at < 500 ? landed : null
}

/** A drag just ended: the click that follows the pointerup must not count as a click on the tab. */
let ended = 0

export function setDropHandler(f: typeof onDrop): void {
  onDrop = f
}

export function useDrag(): DragState | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => state
  )
}

export const justDragged = (): boolean => Date.now() - ended < 250

/** Any drag (tabs, board cards) just ended: the click the browser sends after letting go goes nowhere. */
export function markDragEnd(): void {
  ended = Date.now()
}
// Letting go over a button (a status in the ticket pane, a menu item) must not press it.
window.addEventListener(
  'click',
  (e) => {
    if (!justDragged()) return
    e.preventDefault()
    e.stopPropagation()
  },
  true
)

const EDGE = 0.24
const INSET = 6

function zoneBox(r: DOMRect, zone: Side | 'center'): Box {
  const w = r.width - 2 * INSET
  const h = r.height - 2 * INSET
  const half = { w: w / 2 - INSET / 2, h: h / 2 - INSET / 2 }
  const l = r.left + INSET
  const t = r.top + INSET
  switch (zone) {
    case 'left':
      return { left: l, top: t, width: half.w, height: h }
    case 'right':
      return { left: l + w - half.w, top: t, width: half.w, height: h }
    case 'top':
      return { left: l, top: t, width: w, height: half.h }
    case 'bottom':
      return { left: l, top: t + h - half.h, width: w, height: half.h }
    default:
      return { left: l, top: t, width: w, height: h }
  }
}

/** The value of data-drop-project on the "Other" header. */
export const OTHER_DROP = 'other'

/** What is under the pointer: a project's header (for a session row), a pane's tab bar (with the slot), or one of its five zones. */
function hit(x: number, y: number, item: DragItem): Target | null {
  const el = document.elementFromPoint(x, y)
  const group = item.row ? el?.closest<HTMLElement>('[data-drop-group]') : null
  if (group) {
    const r = group.getBoundingClientRect()
    const [project, g] = group.dataset.dropGroup!.split(':')
    return { kind: 'group', project, group: g, box: { left: r.left, top: r.top, width: r.width, height: r.height } }
  }
  const head = item.row ? el?.closest<HTMLElement>('[data-drop-project]') : null
  if (head) {
    const r = head.getBoundingClientRect()
    const p = head.dataset.dropProject!
    return { kind: 'project', project: p === OTHER_DROP ? null : p, box: { left: r.left, top: r.top, width: r.width, height: r.height } }
  }
  const pane = el?.closest<HTMLElement>('[data-pane]')
  if (!pane) return null
  const id = pane.dataset.pane!
  // The pane's buttons at the end of the strip count as its end: a drop there adds the tab after the last one.
  const end = !el!.closest('[data-tabbar]') && !!el!.closest('[data-pane-tools]')
  const bar = end ? pane.querySelector<HTMLElement>('[data-tabbar]') : el!.closest<HTMLElement>('[data-tabbar]')
  if (bar) {
    const b = bar.getBoundingClientRect()
    const tabs = [...bar.querySelectorAll<HTMLElement>('[data-tab]')]
    let index = tabs.length
    let mark = tabs.length ? Math.min(tabs[tabs.length - 1].getBoundingClientRect().right + 2, b.right - 2) : b.left + 6
    for (let i = 0; i < tabs.length && !end; i++) {
      const r = tabs[i].getBoundingClientRect()
      if (x < r.left + r.width / 2) {
        index = i
        mark = r.left - 2
        break
      }
    }
    return { pane: id, kind: 'tab', index, x: mark, box: { left: b.left, top: b.top, width: b.width, height: b.height } }
  }
  const r = pane.getBoundingClientRect()
  const fx = (x - r.left) / r.width
  const fy = (y - r.top) / r.height
  const d: [Side, number][] = [
    ['left', fx],
    ['right', 1 - fx],
    ['top', fy],
    ['bottom', 1 - fy]
  ]
  const [side, dist] = d.sort((p, q) => p[1] - q[1])[0]
  const zone = dist < EDGE ? side : 'center'
  return { pane: id, kind: 'zone', zone, box: zoneBox(r, zone) }
}

/**
 * Start watching a pointer press on a tab or a session row: past a few pixels it becomes a drag.
 * A plain click stays a click.
 */
export function pressToDrag(e: React.PointerEvent, item: DragItem): void {
  if (e.button !== 0) return
  const sx = e.clientX
  const sy = e.clientY
  let dragging = false
  const move = (ev: PointerEvent): void => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return
      dragging = true
      document.body.classList.add('dragging-tab')
    }
    emit({ item, x: ev.clientX, y: ev.clientY, target: hit(ev.clientX, ev.clientY, item) })
  }
  const stop = (drop: boolean): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('keydown', key, true)
    if (!dragging) return
    ended = Date.now()
    document.body.classList.remove('dragging-tab')
    const t = state?.target
    landed = drop && t ? { item, target: t, at: performance.now() } : null
    emit(null)
    if (drop && t) onDrop(item, t)
  }
  const up = (): void => stop(true)
  const key = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape') return
    ev.preventDefault()
    ev.stopPropagation()
    stop(false)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('keydown', key, true)
}
