// The motion the views share (board, crew, office, side panel lists): the same curves as the working line, the
// side panel's slide and the tab bar, so nothing here moves in a way of its own. Kept apart from React, so the
// tests can run it.
import { actedWithin } from './zen.mts'

/** A section opening or closing by height, as the working line's details do. */
export const EXPAND = { duration: 0.2, ease: [0.2, 0, 0, 1] } as const

/** Items that move to a new place in a list: the tab bar's spring (TAB_MOVE in Panes.tsx). */
export const MOVE = { type: 'spring', stiffness: 560, damping: 40 } as const

/** A short fade for content that arrives or leaves. */
export const FADE = { duration: 0.2, ease: 'easeOut' } as const

/**
 * Whether a change shows at once instead of moving. Zen keeps the views still unless the user just pressed or
 * typed something, so a refresh, another session or a remote edit never moves anything there.
 */
export function quiet(zen: boolean, now = performance.now()): boolean {
  return zen && !actedWithin(now)
}

/**
 * For a tree opened or closed: where each row that is still drawn starts its move, by path. A row that was there
 * before starts at its old place (`from` rows above or below its new one). A new row comes out from under the
 * nearest row above it that was there before, so a folder's entries unfold from the folder. Rows that did not
 * move are left out.
 */
export function rowMoves(before: readonly string[], after: readonly string[]): Map<string, { from: number; fresh: boolean }> {
  const was = new Map<string, number>()
  before.forEach((p, i) => was.set(p, i))
  const out = new Map<string, { from: number; fresh: boolean }>()
  let anchor = -1
  after.forEach((p, i) => {
    const old = was.get(p)
    if (old === undefined) {
      out.set(p, { from: anchor - i, fresh: true })
      return
    }
    anchor = i
    if (old !== i) out.set(p, { from: old - i, fresh: false })
  })
  return out
}
