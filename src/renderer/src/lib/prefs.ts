// The person's UI choices, kept in localStorage as `pref:<name>`. Every default is how LARP behaved before it
// had settings, so an install that never opens them looks the same. Components read a choice with usePref and
// change along when it changes; code outside React reads getPref and listens with onPrefs.
import { useSyncExternalStore } from 'react'

export const DEFAULTS = {
  // Board cards
  'card.cover': true,
  'card.typeIcon': true,
  'card.key': true,
  'card.unread': true,
  'card.agents': true,
  'card.points': true,
  'card.priority': true,
  'card.parent': true,
  /** How many labels a card shows; 0 hides them. */
  'card.labels': 2,
  'card.assignee': false,
  'card.checklist': true,
  'card.subtasks': true,
  /** How many lines of the title a card shows. */
  'card.lines': 3,
  // Columns and the header above the board
  'board.emptyColumns': true,
  'board.header.dates': true,
  'board.header.progress': true,
  'board.header.counts': true,
  'board.header.fetched': true,
  'board.confetti': true,
  /** A card click shows the ticket in a popup over the board (the user's choice, like the QUEST website), or in the ticket panel. */
  'ticket.open': 'popup' as 'panel' | 'popup',
  // Sidebar
  /** The number of unread tickets next to each board, in the sidebar and on its tab. */
  'sidebar.boardBadges': true,
  /** The unread count a pinned web app puts in its title, next to its entry and on its tab. */
  'sidebar.appBadges': true,
  'sidebar.usage': true,
  'sidebar.pr': true,
  /** A pipeline dot on a session's tab and board card when its branch has a pipeline (the Forge panel). */
  'forge.dots': true,
  'sidebar.agentMarks': true,
  'sidebar.dimStopped': true,
  /** The session list: by the latest activity (my message or a finished turn; a row moves at most once a round), newest first, or by state, then the latest change. */
  'sidebar.sort': 'latest' as 'latest' | 'new' | 'status',
  /** The project the sidebar shows alone (a project id), or '' for all of them. */
  'projects.focus': '',
  /** The sidebar offers once to group the sessions into projects by repo; false after it was used or dismissed. */
  'projects.suggest': true,
  /** The "Other" section of the sidebar is folded. Projects keep theirs in projects.json. */
  'projects.otherFolded': false,
  /** How long an archived session stays in its topic group, marked done, before it goes to Archived (shared/groups.mts). */
  'groups.doneKeep': 'nextday' as 'off' | 'day' | 'nextday' | 'week',
  // Sessions
  'pane.view': 'chat' as 'chat' | 'terminal',
  'chat.toolsOpen': false,
  /** Enter sends (Shift+Enter: new line), or Ctrl+Enter sends (Enter: new line). */
  'composer.send': 'enter' as 'enter' | 'ctrl-enter',
  'terminal.fontSize': 13,
  'terminal.cursorBlink': true,
  /** The File and Changes panel beside a session's chat: which side, and whether a session opens with it. */
  'panel.side': 'right' as 'right' | 'left',
  'panel.open': false,
  /** Web links in a session's chat and terminal open in the side panel's browser, or in the person's browser. */
  'browser.links': 'panel' as 'panel' | 'system',
  // Colour scheme: an id from themes/schemes.mts. theme-boot.ts reads it from storage before React.
  'look.scheme': 'larp' as string,
  // Appearance
  'motion': 'system' as 'system' | 'reduce' | 'full',
  // Zen mode (lib/zen.mts): greyscale chrome, fewer marks, nothing moving on its own. Off is LARP as it was.
  'zen': false
}

export type PrefKey = keyof typeof DEFAULTS
export type Pref<K extends PrefKey> = (typeof DEFAULTS)[K]

const EVENT = 'larp:pref'
const cache = new Map<PrefKey, unknown>()

function read<K extends PrefKey>(k: K): Pref<K> {
  if (cache.has(k)) return cache.get(k) as Pref<K>
  let v: Pref<K> = DEFAULTS[k]
  try {
    const raw = localStorage.getItem(`pref:${k}`)
    // A stored value of another type (an older build, a typo by hand) falls back to the default.
    if (raw != null) {
      const p = JSON.parse(raw) as unknown
      if (typeof p === typeof DEFAULTS[k]) v = p as Pref<K>
    }
  } catch {
    /* storage off or bad JSON */
  }
  cache.set(k, v)
  return v
}

export const getPref = read

export function setPref<K extends PrefKey>(k: K, v: Pref<K>): void {
  cache.set(k, v)
  try {
    if (v === DEFAULTS[k]) localStorage.removeItem(`pref:${k}`)
    else localStorage.setItem(`pref:${k}`, JSON.stringify(v))
  } catch {
    /* storage off: the choice lasts until the window reloads */
  }
  dispatchEvent(new CustomEvent(EVENT, { detail: k }))
}

/** Calls `f` with the name of every choice that changes; returns the stop function. */
export function onPrefs(f: (k: PrefKey) => void): () => void {
  const h = (e: Event): void => f((e as CustomEvent<PrefKey>).detail)
  addEventListener(EVENT, h)
  return () => removeEventListener(EVENT, h)
}

export function usePref<K extends PrefKey>(k: K): Pref<K> {
  return useSyncExternalStore(
    (l) => onPrefs((c) => c === k && l()),
    () => read(k)
  )
}

/** Back to how LARP came: every choice above at its default. */
export function resetPrefs(): void {
  for (const k of Object.keys(DEFAULTS) as PrefKey[]) setPref(k, DEFAULTS[k])
}

/** Whether to keep things still: the Appearance choice, or the desktop's own when it is "system". */
export function reducedMotion(): boolean {
  const m = read('motion')
  return m === 'reduce' || (m === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/** Zen on if it is off, off if it is on (the logo, Ctrl+., the palette). Returns the new state. */
export function toggleZen(): boolean {
  const on = !read('zen')
  setPref('zen', on)
  return on
}

/** Whether this key press sends the composer's message (Settings → Sessions → Send with). */
export function sendKey(e: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  if (e.key !== 'Enter' || e.shiftKey) return false
  return read('composer.send') === 'enter' ? true : e.ctrlKey || e.metaKey
}

/** The send key as the tooltips write it. */
export const sendKeys = (): string[] => (read('composer.send') === 'enter' ? ['Enter'] : ['Ctrl', 'Enter'])
