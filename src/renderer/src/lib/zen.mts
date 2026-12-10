// Zen mode: the same layout with the colour, the counters and the motion taken out. The pref is `zen` in
// lib/prefs.ts; main.tsx mirrors it onto <html data-zen>, and styles.css does most of the work from there.
// This file holds the parts that need code: the greyscale status dots, the shortcut, and whether the user
// just did something (motion that follows the user's own action may still run).
import type { DotLook, Group } from './status.mts'

/**
 * A session's dot in zen: shape and grey instead of colour, and nothing moves. Waiting for me (a question, a
 * permission, my turn) is a filled dot in the text colour, working is a filled grey dot, the rest an empty ring
 * (held a plain ring, stopped a dashed one).
 */
export const ZEN_DOT: Record<Group, DotLook> = {
  attention: { colour: 'var(--text)', motion: 'none', hollow: false, dashed: false },
  waiting: { colour: 'var(--text)', motion: 'none', hollow: false, dashed: false },
  working: { colour: 'color-mix(in oklab, var(--text) 45%, var(--bg))', motion: 'none', hollow: false, dashed: false },
  held: { colour: 'color-mix(in oklab, var(--text) 45%, var(--bg))', motion: 'none', hollow: true, dashed: false },
  stopped: { colour: 'var(--muted)', motion: 'none', hollow: true, dashed: true }
}

/** Ctrl+. switches zen on and off. Matched on the key, so it is the full stop wherever a layout puts it. */
export function isZenKey(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key === '.'
}

/**
 * How long after a press or a key a change still counts as the user's own. A sidebar row that moves because I
 * sent a message or dragged it may slide; one that moves because another session finished a turn jumps.
 */
export const ACTED_MS = 700

let last = -Infinity

/** Remembers that the user did something at `now` (ms). Typing in a text field does not count; Enter there does. */
export function markInput(now: number, e?: { type: string; key?: string; target?: unknown }): void {
  if (e?.type === 'keydown' && e.key !== 'Enter') {
    const t = e.target as { tagName?: string; isContentEditable?: boolean } | null | undefined
    if (t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return
  }
  last = now
}

/** Whether the user pressed something within `ms` before `now`. */
export function actedWithin(now: number, ms = ACTED_MS): boolean {
  return now - last <= ms
}

/** For tests: forget the last input. */
export function resetInput(): void {
  last = -Infinity
}

let listening = false

/** Starts listening for presses and keys on the window, once. */
export function watchInput(w: Pick<Window, 'addEventListener'>): void {
  if (listening) return
  listening = true
  const h = (e: Event): void => markInput(performance.now(), e as KeyboardEvent)
  w.addEventListener('pointerdown', h, true)
  w.addEventListener('keydown', h, true)
}

/** A layout animation runs in zen only right after the user did something; off zen it always runs. The `layout`
 *  prop itself stays on: motion measures the old place in the render before the move, so a layout switched on in
 *  the moving render has nothing to slide from. A zero duration lets the element jump instead. */
export function layoutTransition<T extends object>(zen: boolean, base?: T, now = performance.now()): T | { layout: { duration: 0 } } | undefined {
  return !zen || actedWithin(now) ? base : { ...base, layout: { duration: 0 } }
}
