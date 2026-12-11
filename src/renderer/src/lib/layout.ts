// The pane layout as a tree of splits, like tmux or editor groups: any pane can be split to any side,
// splits nest freely, sizes are fractions. All operations are pure.
import { isAgentTab, parseAgentTab } from '../../../../shared/agent-view.mts'

export type Dir = 'row' | 'col'
export type Side = 'left' | 'right' | 'top' | 'bottom'
/** A pane saved before 2026-12-11 may say 'crew' (an orchestrator's helpers); it shows the chat. */
export type View = 'chat' | 'terminal'
/** A pane holds sessions as tabs; `session` is the one shown. */
export type Pane = { t: 'pane'; id: string; session: string | null; tabs: string[]; view?: View; strip?: number }
export type Split = { t: 'split'; id: string; dir: Dir; kids: Node[]; sizes: number[] }
export type Node = Pane | Split

const uid = (): string => Math.random().toString(36).slice(2, 10)

/** Tabs that are not sessions: the board's panes. */
export const BOARD = '@board'
export const TICKET = '@ticket'
/** The office: every session as a blob at a desk. */
export const OFFICE = '@office'
/** The Forge page: open pull and merge requests and review requests across repos. */
export const FORGE = '@forge'
/** The Daily overview: yesterday and today, with the manager's plan. One per window. */
export const DAILY = '@daily'
/** The end-of-day report: done today, open, to review, cost, with the manager's summary. One per window. */
export const EVENING = '@evening'
export const isTool = (id: string | null | undefined): boolean => !!id && id.startsWith('@')
/** A tab that is not a session or a session to be: a board, a page, a panel. Sessions do not open in their panes. */
const isPanelTab = (id: string): boolean => isTool(id) && !isDraftTab(id) && !isAgentTab(id)
/** The board of a tracker other than the first: `@board:<tracker>`. Plain `@board` is the first tracker's. */
export const BOARD_OF = '@board:'
export const boardTab = (tracker: string, first: boolean): string => (first ? BOARD : `${BOARD_OF}${tracker}`)
export const isBoardTab = (id: string | null | undefined): boolean => id === BOARD || (!!id && id.startsWith(BOARD_OF))
/** The tracker a board tab shows; null for the plain `@board` (the first tracker). */
export const trackerOfBoardTab = (id: string): string | null => (id.startsWith(BOARD_OF) ? id.slice(BOARD_OF.length) : null)
/** A Confluence page as a tab: `@cf:<url>`. */
export const PAGE = '@cf:'
export const isPage = (id: string | null | undefined): boolean => !!id && id.startsWith(PAGE)
/** One ticket in a tab of its own (middle click): `@t:PROJ-123`. The plain ticket tab follows the selection. */
export const TICKET_TAB = '@t:'
export const isTicketTab = (id: string | null | undefined): boolean => !!id && id.startsWith(TICKET_TAB)
/**
 * A tab an optional extension owns: `@<id>`. Every other tool tab is the app's own, and a saved layout keeps it
 * whether or not an extension runs.
 */
export const isExtTab = (id: string): boolean =>
  isTool(id) && id !== BOARD && id !== TICKET && id !== OFFICE && id !== FORGE && id !== DAILY && id !== EVENING && !isBoardTab(id) && !isPage(id) && !isTicketTab(id) && !isSideTab(id) && !isAppTab(id) &&
  !isDraftTab(id) && !isAgentTab(id)
/** A pinned web app (Settings → Web apps): `@app:<id>`. */
export const APP = '@app:'
export const appTab = (id: string): string => `${APP}${id}`
export const isAppTab = (id: string | null | undefined): boolean => !!id && id.startsWith(APP)
/** A session's side panel popped out into a pane of its own: `@side:<session id>`. */
export const SIDE = '@side:'
export const sideTab = (session: string): string => `${SIDE}${session}`
export const isSideTab = (id: string | null | undefined): boolean => !!id && id.startsWith(SIDE)
/**
 * A tab for a session that has not started yet: the pane shows the new-session form in it, and the session takes
 * its place once it starts. `@draft:<id>`, so a pane can hold several.
 */
export const DRAFT = '@draft:'
export const draftTab = (): string => `${DRAFT}${uid()}`
export const isDraftTab = (id: string | null | undefined): boolean => !!id && id.startsWith(DRAFT)
/** A subagent's transcript in a tab of its own: `@agent:<session id>:<agent id>` (shared/agent-view.mts). */
export { AGENT_TAB, agentTab, isAgentTab, parseAgentTab } from '../../../../shared/agent-view.mts'
/** A tab that belongs to a session without being it: its popped-out panel, one of its agents. */
export const isOwnedTab = (id: string | null | undefined): boolean => isSideTab(id) || isAgentTab(id)
/** The session a tab belongs to: the session itself, the one whose popped-out panel it is, or whose agent it shows. */
export const ownerOf = (id: string): string => (isSideTab(id) ? id.slice(SIDE.length) : isAgentTab(id) ? (parseAgentTab(id)?.session ?? id) : id)

/**
 * Board and ticket join an existing layout once: board over ticket on the left, the sessions in the middle,
 * extension panels (`extras`, as tabs of one pane) on the right.
 */
export function withBoard(root: Node, extras: string[] = []): Node {
  if (panes(root).some((p) => p.tabs.some(isPanelTab))) return root
  const left: Split = { t: 'split', id: uid(), dir: 'col', kids: [newPane(BOARD), newPane(TICKET)], sizes: [0.55, 0.45] }
  const sessions = panes(root).some((p) => p.tabs.length) ? root : newPane()
  if (!extras.length) return normalize({ t: 'split', id: uid(), dir: 'row', kids: [left, sessions], sizes: [0.55, 0.45] })
  const right: Pane = { t: 'pane', id: uid(), session: extras[0], tabs: [...extras] }
  return normalize({ t: 'split', id: uid(), dir: 'row', kids: [left, sessions, right], sizes: [0.5, 0.32, 0.18] })
}
export const newPane = (session: string | null = null): Pane => ({
  t: 'pane',
  id: uid(),
  session,
  tabs: session ? [session] : []
})

export function panes(n: Node): Pane[] {
  return n.t === 'pane' ? [n] : n.kids.flatMap(panes)
}

export function findPane(n: Node, id: string): Pane | undefined {
  return panes(n).find((p) => p.id === id)
}

export function paneOf(n: Node, session: string): Pane | undefined {
  return panes(n).find((p) => p.tabs.includes(session))
}

function normalize(n: Node): Node {
  if (n.t === 'pane') return n
  const kids: Node[] = []
  const sizes: number[] = []
  n.kids.forEach((k, i) => {
    const c = normalize(k)
    // Flatten a split into its parent when both go the same way.
    if (c.t === 'split' && c.dir === n.dir) {
      c.kids.forEach((kk, j) => {
        kids.push(kk)
        sizes.push(n.sizes[i] * c.sizes[j])
      })
    } else {
      kids.push(c)
      sizes.push(n.sizes[i])
    }
  })
  if (kids.length === 1) return kids[0]
  const sum = sizes.reduce((a, b) => a + b, 0) || 1
  return { ...n, kids, sizes: sizes.map((s) => s / sum) }
}

function replace(n: Node, id: string, f: (n: Node) => Node | null): Node | null {
  if (n.id === id) return f(n)
  if (n.t === 'pane') return n
  const kids: Node[] = []
  const sizes: number[] = []
  n.kids.forEach((k, i) => {
    const r = replace(k, id, f)
    if (r) {
      kids.push(r)
      sizes.push(n.sizes[i])
    }
  })
  if (!kids.length) return null
  return { ...n, kids, sizes }
}

export function setView(root: Node, paneId: string, view: View): Node {
  return replace(root, paneId, (p) => ({ ...(p as Pane), view }))!
}

export function setStrip(root: Node, paneId: string, strip: number): Node {
  return replace(root, paneId, (p) => ({ ...(p as Pane), strip }))!
}

/**
 * Show `session` in a pane: add it as a tab (taking it out of any other pane) and make it active. A tab new to
 * the pane goes at the end, or right after `after` when that is one of the pane's tabs: a tab opened from
 * another one sits next to it, as in a browser. A tab the pane already has stays where it is.
 */
export function setSession(root: Node, paneId: string, session: string | null, after?: string | null): Node {
  // The pane shows it already: the same layout, so a click on the shown tab renders nothing.
  const here = findPane(root, paneId)
  if (here && here.session === session && (!session || here.tabs.includes(session))) return root
  let r = root
  if (session) {
    const other = paneOf(r, session)
    if (other && other.id !== paneId) r = removeTab(r, other.id, session, true)
  }
  return replace(r, paneId, (n) => {
    const p = n as Pane
    if (!session || p.tabs.includes(session)) return { ...p, session }
    const i = after ? p.tabs.indexOf(after) : -1
    const tabs = i < 0 ? [...p.tabs, session] : [...p.tabs.slice(0, i + 1), session, ...p.tabs.slice(i + 1)]
    return { ...p, tabs, session }
  })!
}

/** Open `session` in a pane from that pane's current tab: right after it, or where it already is. */
export function openNext(root: Node, paneId: string, session: string): Node {
  return setSession(root, paneId, session, findPane(root, paneId)?.session)
}

/** The tab `by` places from the active one (wrapping around) becomes active. */
export function stepTab(root: Node, paneId: string, by: number): Node {
  const p = findPane(root, paneId)
  if (!p || p.tabs.length < 2) return root
  const i = Math.max(0, p.tabs.indexOf(p.session ?? ''))
  const n = p.tabs.length
  return setSession(root, paneId, p.tabs[(((i + by) % n) + n) % n])
}

/** Move the active tab one place left (-1) or right (1); at either end it stays. */
export function shiftTab(root: Node, paneId: string, by: -1 | 1): Node {
  const p = findPane(root, paneId)
  const i = p?.session ? p.tabs.indexOf(p.session) : -1
  if (!p || i < 0 || i + by < 0 || i + by >= p.tabs.length) return root
  return moveTab(root, paneId, p.session!, i + by)
}

/**
 * Move the active tab of `from` into `to`, right after the tab active there, and make it active. A pane the
 * move empties closes, as when its last tab is dragged away.
 */
export function tabToPane(root: Node, from: string, to: string): Node {
  const p = findPane(root, from)
  if (!p?.session || from === to || !findPane(root, to)) return root
  return openNext(root, to, p.session)
}

/** Close a tab; the neighbour becomes active. An emptied pane closes when `dropEmpty` and it is not the last. */
export function removeTab(root: Node, paneId: string, session: string, dropEmpty = false): Node {
  const p = findPane(root, paneId)
  if (!p) return root
  const i = p.tabs.indexOf(session)
  const tabs = p.tabs.filter((t) => t !== session)
  if (!tabs.length && dropEmpty && root.t === 'split') return close(root, paneId)
  const active = p.session === session ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : p.session
  return replace(root, paneId, () => ({ ...p, tabs, session: active }))!
}

/** Reorder tabs inside a pane. */
export function moveTab(root: Node, paneId: string, session: string, to: number): Node {
  return replace(root, paneId, (n) => {
    const p = n as Pane
    const tabs = p.tabs.filter((t) => t !== session)
    tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, session)
    return { ...p, tabs }
  })!
}

/** Split `paneId` and put `session` on `side` of it; returns the new tree and the new pane. */
export function split(root: Node, paneId: string, side: Side, session: string | null): { root: Node; pane: Pane } {
  const fresh = newPane(session)
  // A session lives in one pane: splitting it out of another moves it.
  if (session) {
    const other = paneOf(root, session)
    if (other) root = removeTab(root, other.id, session, other.id !== paneId)
    if (!findPane(root, paneId)) paneId = panes(root)[0].id
  }
  const dir: Dir = side === 'left' || side === 'right' ? 'row' : 'col'
  const before = side === 'left' || side === 'top'
  const next = replace(root, paneId, (p) => ({
    t: 'split',
    id: uid(),
    dir,
    kids: before ? [fresh, p] : [p, fresh],
    sizes: [0.5, 0.5]
  }))!
  return { root: normalize(next), pane: fresh }
}

/** Where "New session" was let go: a spot in a pane's tab bar, or one of its zones. The shape of drag.ts's Target. */
export type NewDrop = { pane: string; kind: 'tab'; index: number } | { pane: string; kind: 'zone'; zone: Side | 'center' }

/**
 * "New session" dropped on a pane. On its tab bar or its middle: a new-session tab in that pane (at that spot in the
 * bar, else at the end), made active. On one of its sides: a new empty pane there. An empty pane already shows the
 * form and stays as it is. Returns the new tree and the pane that gets the focus.
 */
export function dropNew(root: Node, t: NewDrop): { root: Node; pane: string } {
  const p = findPane(root, t.pane)
  if (!p || !p.tabs.length) return { root, pane: t.pane }
  if (t.kind === 'zone' && t.zone !== 'center') {
    const r = split(root, p.id, t.zone, null)
    return { root: r.root, pane: r.pane.id }
  }
  const id = draftTab()
  let r = setSession(root, p.id, id)
  if (t.kind === 'tab') r = moveTab(r, p.id, id, t.index)
  return { root: r, pane: p.id }
}

/**
 * A session started (or picked) in a new-session tab takes that tab's place, and is active if the tab was. The
 * session leaves any other pane it was in. Without the tab (closed meanwhile) it opens as a tab in `paneId`.
 */
export function fillDraft(root: Node, paneId: string, draft: string, session: string): Node {
  const home = paneOf(root, draft)
  if (!home) return setSession(root, paneId, session)
  let r = root
  const other = paneOf(r, session)
  if (other && other.id !== home.id) r = removeTab(r, other.id, session, true)
  return replace(r, home.id, (n) => {
    const p = n as Pane
    const active = p.session === draft ? session : p.session
    const tabs = p.tabs.includes(session) ? p.tabs.filter((t) => t !== draft) : p.tabs.map((t) => (t === draft ? session : t))
    return { ...p, tabs, session: active }
  })!
}

/** Remove a pane; the last pane is never removed, it just becomes empty. */
export function close(root: Node, paneId: string): Node {
  if (root.t === 'pane') return root.id === paneId ? { ...root, session: null, tabs: [] } : root
  return normalize(replace(root, paneId, () => null) ?? newPane())
}

export function resize(root: Node, splitId: string, sizes: number[]): Node {
  return replace(root, splitId, (s) => ({ ...(s as Split), sizes }))!
}

/**
 * The tabs a pane keeps mounted, most recently shown first: the one it shows now and up to `max - 1` before it,
 * hidden, so a switch back shows them at once, scrolled where they were. Sessions, boards and every
 * other kind count alike. Only tabs still in the pane for which `keep` holds stay (a session tab whose session
 * is not known yet does not); a closed tab drops out and its view goes with it.
 */
export function keptTabs(prev: readonly string[], shown: string | null, tabs: readonly string[], max: number, keep: (id: string) => boolean): string[] {
  const ok = (t: string | null): t is string => !!t && keep(t)
  const next = [...(ok(shown) ? [shown] : []), ...prev.filter((t) => t !== shown && tabs.includes(t) && ok(t))].slice(0, Math.max(1, max))
  return next.length === prev.length && next.every((t, i) => t === prev[i]) ? (prev as string[]) : next
}

/** Drop sessions that no longer exist; panes that showed them close. */
export function prune(root: Node, exists: (session: string) => boolean): Node {
  let r = root
  for (const p of panes(root)) for (const t of p.tabs) if (!exists(t)) r = removeTab(r, p.id, t, true)
  return r
}

/**
 * Show a session: activate its tab where it already is, else open it as a tab in the focused pane. `from` is
 * the pane whose content asked for it (a helper opened from its lead's chat): a new tab in that pane goes right
 * after its current tab. Without it (the sidebar, the palette) a new tab goes at the end.
 */
export function open(root: Node, session: string, focused: string | null, from: string | null = null): { root: Node; pane: string } {
  const shown = paneOf(root, session)
  if (shown) return { root: setSession(root, shown.id, session), pane: shown.id }
  const here = focused ? findPane(root, focused) : undefined
  const put = (p: Pane): Node => (p.id === from ? openNext(root, p.id, session) : setSession(root, p.id, session))
  // A session goes where sessions are, not into the board's panes; board panes go where I am.
  const forSessions = (p: Pane): boolean => !p.tabs.some(isPanelTab)
  if (isTool(session) || (here && forSessions(here))) {
    const target = here ?? panes(root)[0]
    return { root: put(target), pane: target.id }
  }
  const other = panes(root).find((p) => forSessions(p) && p.tabs.length) ?? panes(root).find(forSessions)
  if (other) return { root: put(other), pane: other.id }
  const r = split(root, (here ?? panes(root)[0]).id, 'right', session)
  return { root: r.root, pane: r.pane.id }
}

/**
 * Tabs of a view LARP no longer has: the vault (removed 2026-12-11). A saved layout may still hold them; they
 * leave it on load.
 */
const gone = (id: string): boolean => id === '@vault' || id.startsWith('@vault:')

/**
 * A saved layout as stored, or null when it is none. Layouts from before tabs get their one session as their
 * only tab; tabs of removed views close, and their panes with them.
 */
export function parseLayout(raw: string | null): Node | null {
  try {
    const n = JSON.parse(raw ?? 'null') as Node | null
    const fix = (x: Node): Node =>
      x.t === 'pane' ? { ...x, tabs: x.tabs ?? (x.session ? [x.session] : []) } : { ...x, kids: x.kids.map(fix) }
    if (n && (n.t === 'pane' || n.t === 'split')) return prune(fix(n), (id) => !gone(id))
  } catch {
    /* ignore */
  }
  return null
}

export function load(): Node {
  try {
    return parseLayout(localStorage.getItem('layout')) ?? newPane()
  } catch {
    return newPane()
  }
}

export function save(n: Node): void {
  try {
    localStorage.setItem('layout', JSON.stringify(n))
  } catch {
    /* ignore */
  }
}
