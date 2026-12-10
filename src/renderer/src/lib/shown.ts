// Whether the tab a component sits in is the one its pane shows. A pane keeps its recently shown session tabs
// mounted but hidden, so a switch back shows them at once; while hidden they hold still.
import { createContext, useContext } from 'react'

export const Shown = createContext(true)

/** False inside a tab its pane keeps hidden: timers and live updates there can wait until it shows again. */
export const useShown = (): boolean => useContext(Shown)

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
