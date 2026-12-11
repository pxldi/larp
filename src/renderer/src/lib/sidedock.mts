// How the side panel sits beside the chat: its width and when opening or closing it slides.
// Kept apart from sidepanel.ts so the tests can run it without React.

/** The narrowest the panel gets, by drag or by a narrow pane. */
export const SIDE_MIN = 280
/**
 * The panel's width until the user drags it. In a single pane of a 1440 px window it leaves the chat its whole
 * 760 px reading column, so opening the panel does not re-wrap the chat's text.
 */
export const SIDE_DEFAULT = 360
/** The share of the pane the default takes at most, so a narrow pane keeps room for the chat. */
const SIDE_SHARE = 40
/** The drag handle between chat and panel. */
export const HANDLE = 7
/**
 * The old default. setSide writes the whole state back, so every session that ever showed the panel stored this
 * width. Read back, it means the user never dragged the panel, and the new default applies.
 */
const OLD_DEFAULT = 480

/**
 * The open tabs and the shown one of a stored panel state. Tabs this build does not know (the vault, removed
 * 2026-12-11) or that cannot show now (`usable`) drop out. A shown tab that cannot show is null (the launcher);
 * a shown tab this build does not know gives way to the last open tab left. The shown tab is always open.
 */
export function storedTabs<T extends string>(tab: unknown, tabs: unknown, known: readonly T[], usable: (t: T) => boolean): { tab: T | null; tabs: T[] } {
  const ok = (t: unknown): t is T => known.includes(t as T)
  let open = Array.isArray(tabs) ? tabs.filter(ok).filter(usable) : []
  const shown = ok(tab) ? (usable(tab) ? tab : null) : tab != null ? (open.at(-1) ?? null) : null
  if (shown && !open.includes(shown)) open = [...open, shown]
  return { tab: shown, tabs: open }
}

/** A width the user dragged the panel to, or null for the default. */
export function storedWidth(w: unknown): number | null {
  return typeof w === 'number' && Number.isFinite(w) && w > 0 && w !== OLD_DEFAULT ? Math.max(SIDE_MIN, Math.round(w)) : null
}

/** The CSS width of the docked panel with its handle: the dragged width, or the default within its share of the pane. */
export function dockWidth(w: number | null): string {
  return w ? `${w + HANDLE}px` : `calc(min(${SIDE_DEFAULT}px, ${SIDE_SHARE}%) + ${HANDLE}px)`
}

/**
 * Opening and closing slide for this long, on an ease-out cubic. A steeper curve (0.22, 1, 0.36, 1) covered 77 %
 * of the way in the first three frames, so the panel seemed to jump and then creep.
 */
export const SLIDE = { duration: 0.2, ease: [0.215, 0.61, 0.355, 1] } as const

/**
 * Whether the panel appears or goes without sliding. It slides only when I open or close it on the session the
 * pane already shows. A tab switch to a session whose panel is in another state, a pop-out (the panel moves to a
 * pane of its own) and, in zen, a change I did not just ask for all show the new state at once.
 */
export function dockInstant(o: { was: string | undefined; now: string | undefined; popped: boolean; zen: boolean; acted: boolean }): boolean {
  return o.was !== o.now || o.popped || (o.zen && !o.acted)
}

/**
 * The side panel views that stay mounted: every tab open in the strip that has shown since the panel mounted.
 * The shown one joins; a tab closed drops out, and its view
 * goes with it. Returns `prev` itself when nothing changed. There are at most as many as there are kinds of view.
 */
export function keptSide<T extends string>(prev: readonly T[], shown: T | null, open: readonly T[]): T[] {
  const next = prev.filter((t) => open.includes(t))
  if (shown && open.includes(shown) && !next.includes(shown)) next.push(shown)
  return next.length === prev.length && next.every((t, i) => t === prev[i]) ? (prev as T[]) : next
}
