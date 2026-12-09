// On Linux under X11 Chromium pastes the primary selection when the middle button is released: into the text
// field under the pointer, or into the focused field when the click lands on something that takes no focus
// (a tab, a card, a link). Blink skips that paste when the default of the release is prevented, and click and
// auxclick still fire, so middle-click actions (closing a tab, a ticket in a new tab, links) keep working.
// Both pointerup and mouseup are cancelled: after a cancelled pointerdown Chromium sends no mouseup at all.
// The terminal keeps it: there a middle click pasting the selection is what Linux users expect.

/** Whether a mouse event should not paste the primary selection: the middle button, outside the terminal. */
export function blocksPaste(e: { button: number; target: EventTarget | null }): boolean {
  if (e.button !== 1) return false
  const t = e.target as { closest?: (selector: string) => unknown } | null
  return !t?.closest?.('.xterm')
}

const UP = ['pointerup', 'mouseup'] as const

/** Listens in the capture phase on the window, so it runs before any handler further in can stop the event. */
export function guardMiddlePaste(win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>): () => void {
  const onUp = (e: Event): void => {
    if (blocksPaste(e as MouseEvent)) e.preventDefault()
  }
  for (const type of UP) win.addEventListener(type, onUp, { capture: true })
  return () => {
    for (const type of UP) win.removeEventListener(type, onUp, { capture: true })
  }
}
