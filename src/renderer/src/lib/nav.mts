// The entries at the top of the sidebar, under "New session": the boards, the ticket, the office, the vault, the
// extension panels and the pinned web apps. Each one can be switched off (Settings → Sidebar, and a step of the setup); "New session"
// cannot. A choice is kept in localStorage as `pref:nav.<id>` ("true" or "false"), like the prefs in prefs.ts,
// but outside its DEFAULTS: extension ids are not known in advance, and the board's default depends on whether
// a board is set up. No stored value means the entry's default.
import { Armchair, Columns3, FileText, NotebookText, Workflow } from 'lucide-react'
import { type ComponentType, useSyncExternalStore } from 'react'
import { BOARD, boardTab, FORGE, OFFICE, TICKET, VAULT } from './layout.ts'

/** What a default can depend on. */
export interface NavFacts {
  /** How many boards are set up. */
  boards: number
  /** A vault folder is set (Settings → Vault). Without one the vault's entry does not exist, whatever its switch says. */
  vault?: boolean
}

export interface NavItem {
  /** `board`, `ticket`, `office`, `forge`, `vault`, or an extension's id. */
  id: string
  label: string
  /** One line for its switch in Settings and in the setup. */
  text: string
  Icon: ComponentType<{ size?: number }>
  /** Shown on a fresh install while the person has not chosen. */
  on: boolean | ((f: NavFacts) => boolean)
  /** Came after the switches: a profile from before them does not get it turned on (see migrateNav). */
  late?: boolean
}

export const BUILTIN: NavItem[] = [
  {
    id: 'board',
    label: 'Board',
    text: 'Your tickets in columns. One entry per board when you have several.',
    Icon: Columns3,
    // Without a board it would open an empty one; it shows by itself once a board is added.
    on: (f) => f.boards > 0
  },
  {
    id: 'ticket',
    label: 'Ticket',
    text: 'The ticket picked on the board. A card click opens it anyway.',
    Icon: FileText,
    on: false
  },
  {
    id: 'office',
    label: 'Office',
    text: 'Your sessions at their desks: who works and who waits for you.',
    Icon: Armchair,
    on: true
  },
  {
    id: 'forge',
    label: 'Forge',
    text: 'Your open pull and merge requests on GitHub and GitLab, and the reviews asked of you.',
    Icon: Workflow,
    on: false,
    late: true
  },
  {
    id: 'vault',
    label: 'Vault',
    text: 'Your notes folder in a tab of its own: the tree beside the note. Only there once a vault folder is set.',
    Icon: NotebookText,
    // Whoever sets a vault folder wants to see it; the entry does not exist before that (navExists).
    on: true,
    late: true
  }
]

/** What an extension panel declares for its entry; `text` and `nav` are optional. */
export interface NavPanel {
  id: string
  label: string
  Icon: ComponentType<{ size?: number }>
  /** One line for its switch. */
  text?: string
  /** Its entry on a fresh install; on when left out. */
  nav?: boolean
}

/**
 * Every entry that can be switched, in sidebar order: the built-in ones, the running extensions' panels, then the
 * web apps (lib/webapp-nav.mts makes their entries). A web app's entry is off until the person switches it on.
 */
export const navItems = (panels: NavPanel[], apps: NavPanel[] = []): NavItem[] => [
  ...BUILTIN,
  ...panels.map((p) => ({ id: p.id, label: p.label, text: p.text ?? `The ${p.label} panel.`, Icon: p.Icon, on: p.nav ?? true })),
  ...apps.map((p) => ({ id: p.id, label: p.label, text: p.text ?? p.label, Icon: p.Icon, on: p.nav ?? false }))
]

/** Whether an entry can show at all: the vault's needs a vault folder. The switch only matters after that. */
export const navExists = (item: Pick<NavItem, 'id'>, f: Pick<NavFacts, 'vault'>): boolean => item.id !== 'vault' || !!f.vault

/** Whether an entry is a web app's (`app:<id>`); its tab is `@app:<id>`. */
export const isAppNav = (id: string): boolean => id.startsWith('app:')

/** The tabs an entry brings into view, with their names: one per board when there are several. */
export function navTabs(item: NavItem, trackers: { id: string; name: string }[]): { tab: string; label: string }[] {
  if (item.id === 'board')
    return trackers.length > 1 ? trackers.map((t, i) => ({ tab: boardTab(t.id, i === 0), label: t.name })) : [{ tab: BOARD, label: 'Board' }]
  if (item.id === 'ticket') return [{ tab: TICKET, label: item.label }]
  if (item.id === 'office') return [{ tab: OFFICE, label: item.label }]
  if (item.id === 'forge') return [{ tab: FORGE, label: item.label }]
  if (item.id === 'vault') return [{ tab: VAULT, label: item.label }]
  return [{ tab: `@${item.id}`, label: item.label }]
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

const KEY = (id: string): string => `pref:nav.${id}`
/** localStorage: `legacy` until a profile from before these switches has kept its extension entries, then `done`. */
export const NAV_MARK = 'larp.nav'
const EVENT = 'larp:nav'

const storage = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The person's choice for an entry, or undefined when they made none. */
export function chosen(id: string, s: Store | null = storage()): boolean | undefined {
  const v = s?.getItem(KEY(id))
  return v === 'true' ? true : v === 'false' ? false : undefined
}

/** Whether the sidebar shows this entry. */
export function navOn(item: NavItem, f: NavFacts, s: Store | null = storage()): boolean {
  if (!navExists(item, f)) return false
  return chosen(item.id, s) ?? (typeof item.on === 'function' ? item.on(f) : item.on)
}

let version = 0
const changed = (): void => {
  version++
  if (typeof dispatchEvent === 'function') dispatchEvent(new Event(EVENT))
}

export function setNav(id: string, on: boolean, s: Store | null = storage()): void {
  try {
    s?.setItem(KEY(id), String(on))
  } catch {
    /* storage off */
  }
  changed()
}

/** Settings → General → Reset: every entry back to its default. */
export function resetNav(s: Store | null = storage()): void {
  if (!s) return
  const keys: string[] = []
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (k?.startsWith('pref:nav.')) keys.push(k)
  }
  for (const k of keys) s.removeItem(k)
  changed()
}

/**
 * Once per profile, before App's first boot writes `board-added`. A profile that ran LARP before these switches
 * existed keeps every entry it showed: each built-in one is stored as on. A fresh one gets the defaults.
 */
export function migrateNav(s: Store | null = storage()): void {
  if (!s || s.getItem(NAV_MARK) != null) return
  const before = s.getItem('board-added') != null
  if (before) for (const it of BUILTIN) if (!it.late && chosen(it.id, s) === undefined) s.setItem(KEY(it.id), 'true')
  s.setItem(NAV_MARK, before ? 'legacy' : 'done')
}

/** At boot, once main says which extensions run: on a profile from before the switches their panels showed, so
 * they stay, whatever an extension declares for a fresh install. */
export function adoptPanels(ids: string[], s: Store | null = storage()): void {
  if (!s || s.getItem(NAV_MARK) !== 'legacy') return
  for (const id of ids) if (chosen(id, s) === undefined) s.setItem(KEY(id), 'true')
  s.setItem(NAV_MARK, 'done')
}

try {
  migrateNav()
} catch {
  /* storage off: every entry at its default */
}

/** Re-renders on every change to an entry's choice; returns whether an entry shows. */
export function useNavOn(): (item: NavItem, f: NavFacts) => boolean {
  useSyncExternalStore(
    (l) => {
      addEventListener(EVENT, l)
      return () => removeEventListener(EVENT, l)
    },
    () => version
  )
  return (item, f) => navOn(item, f)
}
