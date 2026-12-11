// Whether the tab a component sits in is the one its pane shows. A pane keeps its recently shown session tabs
// mounted but hidden, so a switch back shows them at once; while hidden they hold still.
import { createContext, useContext, useLayoutEffect } from 'react'

export const Shown = createContext(true)

/** False inside a tab its pane keeps hidden: timers and live updates there can wait until it shows again. */
export const useShown = (): boolean => useContext(Shown)

/**
 * `Shown` for a hook that only starts and stops work (a poll, a clock): it reads `now` and hears changes through
 * `on`, so the view around it does not render again when it hides or shows. A side panel view (SidePanel.tsx)
 * provides one; elsewhere it is always shown.
 */
export interface ShownStore {
  readonly now: boolean
  on: (f: () => void) => () => void
}
export const ShownSignal = createContext<ShownStore>({ now: true, on: () => () => {} })
export const useShownStore = (): ShownStore => useContext(ShownSignal)

/** A store for ShownSignal; `set` tells its listeners. */
export function shownStore(now: boolean): ShownStore & { set: (v: boolean) => void } {
  const subs = new Set<() => void>()
  const st = {
    now,
    on: (f: () => void) => {
      subs.add(f)
      return () => void subs.delete(f)
    },
    set: (v: boolean) => {
      if (v === st.now) return
      st.now = v
      for (const f of [...subs]) f()
    }
  }
  return st
}

/**
 * A terminal host nobody sees: a hidden tab's, and the chat's own. The host keeps its size, so the session's
 * screen keeps its size too, and the terminal stays in the document (see reprioritize in terms.ts). Its content
 * is not drawn, and xterm's own visibility check pauses the terminal's drawing. Out of layout (display: none),
 * showing the tab laid out the whole terminal again, 15 to 40 ms with the DOM renderer.
 */
export const PARKED: React.CSSProperties = { contentVisibility: 'hidden' }

/**
 * How a kept tab hides: it keeps its box and its layout (so its scroll position), but paints nothing. Content
 * that content-visibility hides is also out of the tab order, find-in-page and hit testing; the box itself sits
 * under the shown tab. No inherited property changes (visibility, pointer-events, inert): each of those restyled
 * every element of the tab on show and hide, 10 to 20 ms per switch for a chat of 150 rows.
 */
export const HIDDEN: React.CSSProperties = { contentVisibility: 'hidden', zIndex: -1 }

/** A tab that hides with the focus inside gives it up, so keys do not go to what nobody sees. */
export function useLetGo(box: React.RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const f = document.activeElement
    if (!active && f instanceof HTMLElement && box.current?.contains(f)) f.blur()
  }, [active, box])
}

/**
 * Run `f` once the next frame is painted; returns a cancel. A tab switch reads layout here (focus, a tab's
 * offset) only after the browser has laid the shown tab out for that frame, so the read costs nothing. Read in
 * the switch itself, each one laid out the chat again: about 15 ms apiece.
 */
export function afterPaint(f: () => void): () => void {
  let t = 0
  const raf = requestAnimationFrame(() => {
    t = window.setTimeout(f, 0)
  })
  return () => {
    cancelAnimationFrame(raf)
    clearTimeout(t)
  }
}

/**
 * A click on the gap between panes or on a divider leaves a collapsed selection (a caret) in a box that holds the
 * panes. With that caret there and 8 kept tabs, style and layout took 1.3 s of every 5 s while sessions streamed,
 * against 0.4 s without it or with the hidden tabs out of layout. A caret outside text fields shows nothing and does
 * nothing, so it goes once the button is up.
 */
export function dropStrayCarets(): () => void {
  const check = (): void => {
    const s = getSelection()
    if (!s || s.type !== 'Caret') return
    const f = document.activeElement
    if (f instanceof HTMLElement && (f.isContentEditable || f.tagName === 'INPUT' || f.tagName === 'TEXTAREA')) return
    const n = s.anchorNode
    const el = n instanceof Element ? n : n?.parentElement
    if (!el || (el as HTMLElement).isContentEditable) return
    if (el.querySelector('[data-tab-hidden]')) s.removeAllRanges()
  }
  const up = (): void => void setTimeout(check, 0)
  addEventListener('pointerup', up, true)
  return () => removeEventListener('pointerup', up, true)
}
