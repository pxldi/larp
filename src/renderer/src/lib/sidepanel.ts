// The side panel next to a session: whether it is open, its tabs and the one shown, how wide, which file the
// reader shows.
// Kept per session in localStorage (`side:<id>`); every change goes out as a `larp:side` event, so the pane,
// its header icons and a popped-out copy all follow.
import { useEffect, useRef, useState } from 'react'
import type { Session } from '../../../../shared/protocol'
import type { DiffRange, RangePick } from '../../../../shared/files.mts'
import { getPref, onPrefs, usePref } from './prefs'
import { storedTabs, storedWidth } from './sidedock.mts'
import { useShownStore } from './shown'

/** What the panel can show, one tab each. */
export type SideTab = 'changes' | 'browser' | 'files' | 'terminal' | 'tasks' | 'agent'
const TABS: SideTab[] = ['changes', 'browser', 'files', 'terminal', 'tasks', 'agent']

export interface OpenFile {
  path: string
  line: number | null
  /** The last line of a range to mark, from a show_in_panel card. */
  end?: number | null
  /** Changes on every open, so a second click on the same link scrolls again. */
  at: number
}

/** A page of the panel's browser. The page itself lives in main; this is what survives a restart. */
export interface SidePage {
  id: string
  /** The address it shows, or '' for a new page that has none yet. */
  url: string
  title: string
  /** Set when something asked it to load `url` (a link, the address bar); a new value loads it again. */
  go?: number
}

export interface SideBrowser {
  pages: SidePage[]
  active: string | null
}

export interface SideState {
  open: boolean
  /** The tab shown; null shows the launcher. */
  tab: SideTab | null
  /** The tabs open in the panel's strip, in order. */
  tabs: SideTab[]
  /** The width the user dragged the panel to; null for the default (sidedock.mts). */
  width: number | null
  file: OpenFile | null
  /** Files opened before, newest first. */
  recent: string[]
  /** The Files tab shows the explorer (true) or the reader (false). */
  tree: boolean
  /** The file Changes scrolls to and opens, relative to the session's folder. */
  diff: { path: string; at: number } | null
  /** The browser tab's pages. */
  browser: SideBrowser
  /** The repository Changes shows (RepoChoice.dir); null is the session's own folder. */
  root: string | null
  /** The range Changes shows; null is the working copy against the base branch (the view it always had). */
  range: DiffRange | null
  /** One step of the range: a commit's index, or the commits' count for the uncommitted changes. Null: all. */
  step: number | null
  /** The task Tasks marks, from a show_in_panel card: a background task's, subagent's or helper's id. */
  task?: { id: string; at: number } | null
  /** The subagent the agent tab shows, by its agent id. */
  agent?: { id: string; at: number } | null
}

const KEY = (id: string): string => {
  const project = getPref('projects.focus')
  return project ? `workspace:side:${project}:${id}` : `side:${id}`
}

// ---- Defaults for a session that never had the panel: Settings → Sessions → Side panel.

export interface SideDefaults {
  /** Which side of the chat the panel opens on. */
  side: 'right' | 'left'
  /** Sessions open with the panel shown. */
  open: boolean
}

export const sideDefaults = (): SideDefaults => ({ side: getPref('panel.side'), open: getPref('panel.open') })

export function useSideDefaults(): SideDefaults {
  return { side: usePref('panel.side'), open: usePref('panel.open') }
}

// ---- Per session

/**
 * The shown tab is always one of the open tabs: setting `tab` alone opens it too. A state stored before the
 * panel had tabs (a `tab`, no `tabs`) opens on that tab; tabs this build does not know drop out (storedTabs).
 */
function normal(s: SideState): SideState {
  // The agent tab shows one agent; without one it has nothing to show.
  const { tab, tabs } = storedTabs(s.tab, s.tabs, TABS, (t) => t !== 'agent' || !!s.agent?.id)
  const b = s.browser
  const pages = b && Array.isArray(b.pages) ? b.pages.filter((p) => p && typeof p.id === 'string' && typeof p.url === 'string') : []
  const active = b && pages.some((p) => p.id === b.active) ? b.active : (pages[0]?.id ?? null)
  const { note: _note, reviewing: _reviewing, jump: _jump, ...rest } = s as SideState & { note?: unknown; reviewing?: unknown; jump?: unknown }
  const range = rest.range && (rest.range.kind as string) === 'fixes' ? null : rest.range
  return { ...rest, range, tab, tabs, width: storedWidth(s.width), browser: { pages, active } }
}

export function getSide(id: string): SideState {
  const base: SideState = {
    open: sideDefaults().open,
    tab: null,
    tabs: [],
    width: null,
    file: null,
    recent: [],
    tree: true,
    diff: null,
    browser: { pages: [], active: null },
    root: null,
    range: null,
    step: null
  }
  try {
    const raw = localStorage.getItem(KEY(id)) ?? localStorage.getItem(`side:${id}`)
    return normal(raw ? { ...base, ...(JSON.parse(raw) as Partial<SideState>) } : base)
  } catch {
    return base
  }
}

export function setSide(id: string, f: (s: SideState) => Partial<SideState>): void {
  const cur = getSide(id)
  const next = normal({ ...cur, ...f(cur) })
  // A card's task stays marked while Tasks shows it; a later visit to Tasks starts unmarked.
  if (next.task && (!next.open || next.tab !== 'tasks')) next.task = null
  try {
    localStorage.setItem(KEY(id), JSON.stringify(next))
  } catch {
    /* ignore */
  }
  dispatchEvent(new CustomEvent('larp:side', { detail: id }))
}

export function useSide(id: string | null | undefined): SideState | null {
  const [s, setS] = useState(() => (id ? getSide(id) : null))
  useEffect(() => {
    setS(id ? getSide(id) : null)
    if (!id) return
    const h = (e: Event): void => {
      const d = (e as CustomEvent<string>).detail
      if (d === id) setS(getSide(id))
    }
    addEventListener('larp:side', h)
    const off = onPrefs((k) => (k === 'panel.open' || k === 'projects.focus') && setS(getSide(id)))
    return () => {
      removeEventListener('larp:side', h)
      off()
    }
  }, [id])
  return s
}

/** Show a file in the session's reader, scrolled to the line. A popped-out panel is brought to the front. */
export function openFile(session: string, path: string, line: number | null, end: number | null = null): void {
  setSide(session, (s) => ({
    open: true,
    tab: 'files',
    tree: false,
    file: { path, line, end, at: Date.now() },
    recent: [path, ...s.recent.filter((p) => p !== path)].slice(0, 12)
  }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
}

/** Open the panel on a tab, or close it when that tab is already showing (the shortcuts). */
export function toggleTab(session: string, tab: SideTab): void {
  setSide(session, (s) => (s.open && s.tab === tab ? { open: false } : { open: true, tab }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
}

/** Show that view in the panel, opening the panel when it is closed (the palette's side panel items). */
export function showTab(session: string, tab: SideTab): void {
  setSide(session, () => ({ open: true, tab }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
}

/** Open or close the panel; with no tab open it shows the launcher. */
export function togglePanel(session: string): void {
  setSide(session, (s) => ({ open: !s.open }))
}

/** The + in the panel's strip: the launcher, with the open tabs left as they are. */
export function showLauncher(session: string): void {
  setSide(session, () => ({ tab: null }))
}

/**
 * Close one tab of the panel; the one next to it shows, or the launcher when it was the last. Closing the
 * browser closes its pages, like closing a browser window.
 */
export function closeTab(session: string, tab: SideTab): void {
  if (tab === 'browser') window.pages?.closeSession(session)
  setSide(session, (s) => {
    const i = s.tabs.indexOf(tab)
    const tabs = s.tabs.filter((t) => t !== tab)
    return {
      tabs,
      tab: s.tab === tab ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : s.tab,
      ...(tab === 'browser' ? { browser: { pages: [], active: null } } : {})
    }
  })
}

/** Show a changed file's diff in the Changes tab. `path` is relative to the session's folder. */
export function openDiff(session: string, path: string): void {
  setSide(session, () => ({ open: true, tab: 'changes', diff: { path, at: Date.now() } }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
}

/**
 * Open a session's Changes tab on a repository and a range. `root`: a repository folder (absolute; null or
 * left out: the session's own folder). `range`: a range Changes handed out, or a pick to resolve first
 * (`{ kind: 'text', text: 'A..B' }`); left out, the working copy view. Resolves to an error message when the
 * pick names nothing, else null.
 */
export async function openChanges(session: string, opts: { root?: string | null; range?: DiffRange | RangePick | null } = {}): Promise<string | null> {
  const root = opts.root ?? null
  let range: DiffRange | null = null
  const want = opts.range ?? null
  if (want && 'label' in want) range = want.kind === 'worktree' ? null : want
  else if (want && want.kind !== 'worktree') {
    const got = await window.files.resolve(session, want, root).catch((e: Error) => ({ error: e.message }))
    if ('error' in got) return got.error
    range = got.range
  }
  setSide(session, () => ({ open: true, tab: 'changes', root, range, step: null }))
  dispatchEvent(new CustomEvent('larp:side-show', { detail: session }))
  return null
}

/** How often a side panel view refreshes while its session works. */
export const POLL_MS = 3000

/**
 * Run `load` now, on every status change of the session, and every POLL_MS while it works. A tick while the
 * last run is still busy is skipped. Returns whether a run is busy and a function to run it again now. Changes
 * and the explorer share it, so both follow the session the same way.
 *
 * A view the panel keeps hidden (lib/shown.ts) does not run it. Shown again, it runs once if anything it follows
 * changed meanwhile or the last run is older than POLL_MS.
 */
export function useSessionRefresh(s: Session, load: (live: () => boolean) => Promise<unknown>, deps: unknown[] = []): { busy: boolean; again: () => void } {
  const [busy, setBusy] = useState(false)
  const [n, setN] = useState(0)
  const fn = useRef(load)
  fn.current = load
  // Heard, not rendered: a switch to or from the view does not render it again for this.
  const shown = useShownStore()
  const working = s.running && (s.status === 'working' || s.status === 'new')
  const key = JSON.stringify([s.id, s.status, working, n, ...deps])
  // What the last finished run was for, and when it started. A run cut off by a hide does not count.
  const last = useRef<{ key: string; at: number } | null>(null)
  useEffect(() => {
    // Which start the work belongs to; 0 while stopped. A run from before a stop does not count.
    let gen = 0
    let next = 0
    let running = false
    let t: ReturnType<typeof setInterval> | undefined
    const tick = (): void => {
      if (running) return
      running = true
      const g = gen
      const run = { key, at: Date.now() }
      setBusy(true)
      fn.current(() => gen === g).finally(() => {
        if (gen !== g) return
        running = false
        setBusy(false)
        last.current = run
      })
    }
    const start = (): void => {
      gen = ++next
      const l = last.current
      if (!l || l.key !== key || Date.now() - l.at >= POLL_MS) tick()
      if (working) t = setInterval(tick, POLL_MS)
    }
    const stop = (): void => {
      gen = 0
      running = false
      clearInterval(t)
      setBusy(false)
    }
    if (shown.now) start()
    const off = shown.on(() => (shown.now ? start() : stop()))
    return () => {
      off()
      stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, s.id, s.status, working, n, ...deps])
  return { busy, again: () => setN((x) => x + 1) }
}
