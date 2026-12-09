// How a session's state looks from outside the session (tab, sidebar row, palette, board card): a coloured
// dot. Spinners belong inside a session's own view only.

export type Group = 'attention' | 'waiting' | 'working' | 'stopped'

export const GREEN = 'var(--ok)'
export const YELLOW = 'var(--warn)'
export const RED = 'var(--bad)'

export const COLOR: Record<Group, string> = {
  attention: YELLOW,
  waiting: YELLOW,
  working: GREEN,
  stopped: 'var(--muted)'
}

/**
 * breathe: the dot fades in and out slowly, so a working session reads as alive without a spinner.
 * ping: a ring grows out of the dot, for a session that waits on a question or a permission.
 * A stopped session is a hollow ring.
 */
export type DotMotion = 'breathe' | 'ping' | 'none'

export interface DotLook {
  colour: string
  motion: DotMotion
  hollow: boolean
}

export const DOT: Record<Group, DotLook> = {
  working: { colour: COLOR.working, motion: 'breathe', hollow: false },
  attention: { colour: COLOR.attention, motion: 'ping', hollow: false },
  waiting: { colour: COLOR.waiting, motion: 'none', hollow: false },
  stopped: { colour: COLOR.stopped, motion: 'none', hollow: true }
}
