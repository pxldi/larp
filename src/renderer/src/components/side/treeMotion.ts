// Opening and closing folders in the side panel's trees (Files and Vault). Both draw only the rows in view at a
// fixed height, so a folder's entries cannot unfold by height; the rows in view move by a Web Animation instead.
import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react'
import { reducedMotion } from '@/lib/prefs'
import { EXPAND, rowMoves } from '@/lib/viewmotion.mts'

/** How long after a press the tree's next changes still move: Files loads a folder's entries only when it opens. */
const ARMED_MS = 1500
const EASE = `cubic-bezier(${EXPAND.ease.join(', ')})`

/**
 * After `arm()` (a folder opened or closed by the user), the rows below slide to their new place and the folder's
 * new entries come out from under it, fading in. Other changes (a refresh, the filter) show at once. Reduced
 * motion keeps the fade only. `attr` is the attribute that holds each drawn row's path.
 */
export function useTreeMotion(box: RefObject<HTMLElement | null>, attr: string, rows: readonly { path: string }[], rowH: number): () => void {
  const before = useRef(rows)
  const until = useRef(0)
  useLayoutEffect(() => {
    const was = before.current
    before.current = rows
    const el = box.current
    if (was === rows || !el || performance.now() > until.current) return
    const moves = rowMoves(
      was.map((r) => r.path),
      rows.map((r) => r.path)
    )
    if (!moves.size) return
    const still = reducedMotion()
    // A row from far away (a big folder closed above it) starts at most one view's height off.
    const cap = el.clientHeight || 600
    for (const n of el.querySelectorAll<HTMLElement>(`[${attr}]`)) {
      const m = moves.get(n.getAttribute(attr) ?? '')
      if (!m) continue
      const y = `translateY(${Math.max(-cap, Math.min(cap, m.from * rowH))}px)`
      const frames = still
        ? m.fresh
          ? [{ opacity: 0 }, { opacity: 1 }]
          : null
        : m.fresh
          ? [{ opacity: 0, transform: y }, { opacity: 1, transform: 'none' }]
          : [{ transform: y }, { transform: 'none' }]
      if (frames) n.animate(frames, { duration: EXPAND.duration * 1000, easing: EASE })
    }
  }, [rows, box, attr, rowH])
  return useCallback(() => void (until.current = performance.now() + ARMED_MS), [])
}
