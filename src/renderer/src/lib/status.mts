// How a session's state looks from outside the session (tab, sidebar row, palette, board card): a coloured
// dot. Spinners belong inside a session's own view only.
import type { Turn } from '../../../../shared/held.mts'

/** held: its turn ended, but its helpers or background agents work on and will come back to it. */
export type Group = Turn

export const GREEN = 'var(--ok)'
export const YELLOW = 'var(--warn)'
export const RED = 'var(--bad)'

export const COLOR: Record<Group, string> = {
  attention: YELLOW,
  waiting: 'var(--muted)',
  working: GREEN,
  held: GREEN,
  stopped: 'var(--muted)'
}

/**
 * breathe: the dot fades in and out slowly, so a working session reads as alive without a spinner.
 * ping: a ring grows out of the dot, for a session that waits on a question or a permission.
 * A stopped session is a hollow dashed ring. A held one is a green ring that breathes like the working dot: work
 * goes on, but not in the session itself, and the shape keeps it apart from working without motion too.
 */
export type DotMotion = 'breathe' | 'ping' | 'none'

export interface DotLook {
  colour: string
  motion: DotMotion
  hollow: boolean
  /** A hollow ring drawn in dashes (stopped). */
  dashed: boolean
}

export const DOT: Record<Group, DotLook> = {
  working: { colour: COLOR.working, motion: 'breathe', hollow: false, dashed: false },
  attention: { colour: COLOR.attention, motion: 'ping', hollow: false, dashed: false },
  waiting: { colour: COLOR.waiting, motion: 'none', hollow: false, dashed: false },
  held: { colour: COLOR.held, motion: 'breathe', hollow: true, dashed: false },
  stopped: { colour: COLOR.stopped, motion: 'none', hollow: true, dashed: true }
}
