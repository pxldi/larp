// The boards' state, shared by their panes (board, ticket, pages). One store per tracker: its snapshot,
// columns with local order, optimistic moves, sub-tasks, unread activity by others, which ticket is in
// focus, and the sessions per ticket. The stores are chained, so any pane reaches any board; a bare key
// (chat, a panel, a link) finds its board by prefix. Ported from jiradash's App; the layout is Atlas ADE's now.
import { useShown } from '@/lib/shown'
import {
  closestCenter,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  type SensorDescriptor,
  type SensorOptions,
  type UniqueIdentifier,
  useSensor,
  useSensors
} from '@dnd-kit/core'
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useStable } from '@/lib/stable'
import { toast } from 'sonner'
import type { Activity, AgentSession, Column as Col, Issue, Snapshot, StatusCategory, TrackerInfo, TrackerList } from '../../../../shared/board'
import { isTicketKey, keyInHref, routeKey } from '../../../../shared/keys.mts'
import { agentsByTicket, agentsOnCards as agentsOnCardsOf } from './agents.mts'
import { isConfluence } from './Confluence'
import { boardTab, isTicketTab, TICKET, TICKET_TAB } from '@/lib/layout'
import { statusLook } from './icons'
import { describeActivity } from './activity'
import { addActivity, readTicket, unreadCards as unreadCardsOf, unreadCount as unreadCountOf } from './unread.mts'
import { flyTicket } from '../components/TicketGhost'
import { markDragEnd } from '@/lib/drag'
import { DONE_DEFAULT, DONE_DEFAULT_EVENT } from '../settings/store'
import { getPref } from '@/lib/prefs'
import { openTicketPopup } from './popup'
import { type BoardActions, BoardContext, IconContext } from './context'

export type Cols = Record<string, string[]>
type Order = Record<string, string[]>

export const colId = (i: number): string => `col:${i}`
const colIndex = (id: string): number => Number(id.slice(4))

/**
 * A board's own entry in localStorage (`order:jira`). The first tracker also reads the entry from before
 * there were several (`order`), so card order, unread marks and the backlog switch carry over.
 */
function stored(name: string, tracker: string, first: boolean): string | null {
  try {
    return localStorage.getItem(`${name}:${tracker}`) ?? (first ? localStorage.getItem(name) : null)
  } catch {
    return null
  }
}
function store(name: string, tracker: string, value: string): void {
  try {
    localStorage.setItem(`${name}:${tracker}`, value)
  } catch {
    /* not critical */
  }
}

function loadOrder(tracker: string, first: boolean): Order {
  try {
    return JSON.parse(stored('order', tracker, first) ?? '{}') as Order
  } catch {
    return {}
  }
}

function saveOrder(tracker: string, columns: Col[], cols: Cols): void {
  const order: Order = {}
  columns.forEach((c, i) => (order[c.name] = cols[colId(i)] ?? []))
  store('order', tracker, JSON.stringify(order))
}

/** Distribute issues into board columns: local order first, then sprint before backlog, each by the tracker's rank. */
function buildCols(columns: Col[], issues: Issue[], showBacklog: boolean, order: Order): Cols {
  const cols: Cols = {}
  columns.forEach((c, i) => {
    const mine = issues.filter((x) => c.statusIds.includes(x.statusId) && (showBacklog || x.inSprint))
    const local = order[c.name] ?? []
    const rank = (k: string): number => {
      const l = local.indexOf(k)
      if (l >= 0) return l
      const at = mine.findIndex((x) => x.key === k)
      return (mine[at].inSprint ? 10_000 : 20_000) + at
    }
    cols[colId(i)] = mine.map((x) => x.key).sort((a, b) => rank(a) - rank(b))
  })
  return cols
}

/** How a board shows its done columns: as they are, faded, or folded into a narrow strip. */
export type DoneMode = 'show' | 'fade' | 'collapse'
/** One column's look: `open` is a column of `collapse` that was unfolded. */
export type Fold = 'show' | 'fade' | 'open' | 'closed'

export function categoryOf(col: { name: string; category?: StatusCategory }): StatusCategory {
  if (col.category) return col.category
  const k = statusLook(col.name).kind
  return k === 'done' ? 'done' : k === 'progress' || k === 'review' ? 'indeterminate' : 'new'
}

/**
 * A value kept outside React state. Components read only the part they need (`useLive`), so a change
 * re-renders them and nothing above them. Drag state lives here: a pointer move must not rebuild the
 * board's store, because every pane that reads the boards would render again.
 */
export class Live<T extends object> {
  private subs = new Set<() => void>()
  constructor(private v: T) {}
  get = (): T => this.v
  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f)
    return () => void this.subs.delete(f)
  }
  set(p: Partial<T>): void {
    const n = { ...this.v, ...p }
    if ((Object.keys(n) as (keyof T)[]).every((k) => n[k] === this.v[k])) return
    this.v = n
    for (const f of this.subs) f()
  }
}

/** `pick` must return a primitive or an object the store already holds, or React renders forever. */
export function useLive<T extends object, S>(live: Live<T>, pick: (v: T) => S): S {
  return useSyncExternalStore(live.subscribe, () => pick(live.get()))
}

/** A board's drag while it runs. `cols` is the order the board shows; the store's own `cols` changes once, on drop. */
export interface DragState {
  activeKey: string | null
  overCol: string | null
  originCol: string | null
  cols: Cols | null
  /** Pane outside the board under the pointer. */
  dropPane: string | null
}
const NO_DRAG: DragState = { activeKey: null, overCol: null, originCol: null, cols: null, dropPane: null }

/** The card being dragged on any board and the pane outside the board it is over (drop hints on panes). */
export const ticketDrag = new Live<{ key: string | null; pane: string | null }>({ key: null, pane: null })
export const useTicketDrag = (): { key: string | null; pane: string | null } => useLive(ticketDrag, (v) => v)

export const cleanErr = (e: Error): string => e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')

export interface Board {
  tracker: TrackerInfo
  snap: Snapshot | null
  error: string | null
  refreshing: boolean
  firstPaint: boolean
  issues: Record<string, Issue>
  subs: Record<string, Issue>
  cols: Cols
  columns: Col[]
  pending: Set<string>
  selected: string | null
  focusKey: string | null
  focus: Issue | null
  focusIsSub: boolean
  boardSelected: string | null
  subsByParent: Record<string, Issue[]>
  progress: Record<string, { done: number; total: number }>
  unread: Record<string, Activity[]>
  unreadCards: Record<string, boolean>
  /** How many of the cards the board shows have the dot (unread.mts), for its sidebar entry and tab. */
  unreadCount: number
  recent: Activity[] | null
  agentsByKey: Record<string, AgentSession[]>
  agentsOnCards: Record<string, AgentSession[]>
  sprintIssues: Issue[]
  backlogCount: number
  showBacklog: boolean
  doneMode: DoneMode
  setDoneMode: (m: DoneMode) => void
  /** How each column shows, by column id. */
  folds: Record<string, Fold>
  /** Unfold or fold a done column (by name) while the board collapses them. */
  toggleDone: (name: string) => void
  knows: (key: string) => boolean
  lookup: (key: string) => Issue | undefined
  /** Any ticket by key (board, sub-tasks, fetched ones), for tabs of their own. */
  issueFor: (key: string) => Issue | undefined
  ensure: (key: string) => void
  select: (key: string, origin?: string | null) => void
  unpin: () => void
  openCard: (key: string) => void
  /** A ticket key from anywhere (a panel, chat): show it when it is mine, else open Jira. */
  openTicket: (key: string) => void
  moveTo: (key: string, to: number) => void
  moveAny: (key: string, to: number) => void
  createSubtask: (parentKey: string, summary: string) => Promise<boolean>
  assign: (key: string, accountId: string | null, name: string | null) => Promise<void>
  refresh: () => void
  toggleBacklog: () => void
  copyKey: (key: string) => void
  dnd: {
    sensors: SensorDescriptor<SensorOptions>[]
    collision: CollisionDetection
    /** The running drag; the board's columns read it. */
    state: Live<DragState>
    onDragStart: (e: DragStartEvent) => void
    onDragOver: (e: DragOverEvent) => void
    onDragEnd: (e: DragEndEvent) => void
    onDragCancel: () => void
  }
  /** Fire confetti from a card (set by the pane that owns the canvas). */
  celebrateRef: React.RefObject<(key: string) => void>
  /** For the board's cards and menus (BoardContext, IconContext). */
  actions: BoardActions
  icons: Record<string, string>
}

/** What the window needs from the board side as a whole, besides the stores. */
interface Callbacks {
  sessions: Record<string, AgentSession>
  /** Bring the ticket pane into view (a ticket was picked); `origin` is the pane the click came from. */
  onShowTicket: (origin: string | null) => void
  /** Open a Confluence page as a tab, next to where the link was. */
  onOpenPage: (url: string, origin: string | null) => void
  /** Middle click on a ticket: a tab of its own in the pane of the click. */
  onOpenTicketTab: (key: string, origin: string | null) => void
  /** A card was dropped onto a pane outside the board (a chat: context; an empty pane: a session). */
  onDropTicket: (key: string, pane: string, tracker: string) => void
  /** The ticket's session button: the New session dialog with this ticket linked. */
  onNewSession: (key: string, epic: string | null) => void
}

export interface Boards {
  trackers: TrackerInfo[]
  /** trackers.json could not be read. */
  error: string | null
  /** Still asking main which trackers there are. */
  loading: boolean
  boards: Record<string, Board>
  /** The first tracker: plain `@board` tabs show it, unknown prefixes go to it. */
  primary: Board | null
  /** The board of the plain ticket tab: the one a ticket was last picked on. */
  ticketBoard: Board | null
  /** The board a key belongs to (by prefix, else the first one). */
  boardFor: (key: string) => Board | null
  /** Show a ticket from anywhere (chat, a panel, a notification) in the ticket pane of its board. */
  select: (key: string, origin?: string | null) => void
  /** Confluence pages open in the sheet (last one shown). */
  pages: string[]
  setPages: (f: (p: string[]) => string[]) => void
  /** Open the New session dialog for a ticket. */
  newSession: (key: string, epic: string | null) => void
}

const BoardsCtx = createContext<Boards | null>(null)
/** The board of the pane a component is in (TrackerScope). */
const ScopeCtx = createContext<Board | null>(null)

/**
 * Inside a tab its pane keeps hidden, the boards hold the value they had when it hid: a new snapshot does not
 * render a board or ticket nobody sees. It renders with what changed once the tab shows.
 */
export function HoldBoards({ children }: { children: ReactNode }) {
  const shown = useShown()
  const now = useContext(BoardsCtx)
  const held = useRef(now)
  if (shown || !held.current) held.current = now
  return <BoardsCtx.Provider value={held.current}>{children}</BoardsCtx.Provider>
}

export function useBoards(): Boards {
  const b = useContext(BoardsCtx)
  if (!b) throw new Error('BoardsProvider missing')
  return b
}

/** The board of the surrounding pane; outside one, the first board. */
export function useTracker(): Board | null {
  const scoped = useContext(ScopeCtx)
  const all = useContext(BoardsCtx)
  return scoped ?? all?.primary ?? null
}

/** The id of the surrounding pane's tracker ('' before any is known). */
export const useTrackerId = (): string => useTracker()?.tracker.id ?? ''

/** Cards, menus and icons inside belong to this board. */
export function TrackerScope({ board, children }: { board: Board; children: ReactNode }) {
  return (
    <ScopeCtx.Provider value={board}>
      <BoardContext.Provider value={board.actions}>
        <IconContext.Provider value={board.icons}>{children}</IconContext.Provider>
      </BoardContext.Provider>
    </ScopeCtx.Provider>
  )
}

/**
 * Every tracker main runs, one store each. `focusedTab` is the tab with the keyboard: arrows, digits, R and B
 * act on the board it shows.
 */
export function BoardsProvider({ focusedTab, children, ...cb }: Callbacks & { focusedTab: string | null; children: ReactNode }) {
  const [list, setList] = useState<TrackerList | null>(null)
  const [ticketTracker, setTicketTracker] = useState<string | null>(null)
  const [pages, setPages] = useState<string[]>([])
  useEffect(() => {
    void window.board.trackers().then(setList)
    return window.board.onTrackers(setList)
  }, [])
  const trackers = list?.trackers ?? []
  const shared = { ...cb, focusedTab, ticketTracker, onPicked: setTicketTracker, pages }
  const end = (boards: Record<string, Board>): ReactNode => (
    <Join
      boards={boards}
      trackers={trackers}
      list={list}
      ticketTracker={ticketTracker}
      pages={pages}
      setPages={setPages}
      cb={cb}
    >
      {children}
    </Join>
  )
  const chain = (i: number, boards: Record<string, Board>): ReactNode =>
    i === trackers.length ? (
      end(boards)
    ) : (
      <TrackerStore key={trackers[i].id} tracker={trackers[i]} first={i === 0} {...shared}>
        {(b) => chain(i + 1, { ...boards, [trackers[i].id]: b })}
      </TrackerStore>
    )
  return <>{chain(0, {})}</>
}

/** The end of the chain: all boards known, the context for everything below, and the listeners that exist once. */
function Join({
  boards,
  trackers,
  list,
  ticketTracker,
  pages,
  setPages,
  cb,
  children
}: {
  boards: Record<string, Board>
  trackers: TrackerInfo[]
  list: TrackerList | null
  ticketTracker: string | null
  pages: string[]
  setPages: (f: (p: string[]) => string[]) => void
  cb: Callbacks
  children: ReactNode
}) {
  boards = useStable(boards)
  const primary = trackers.length ? (boards[trackers[0].id] ?? null) : null
  const boardFor = (key: string): Board | null => {
    // The board that has the card wins: two boards of one QUEST project share a prefix.
    const holder = Object.values(boards).find((b) => b.issues[key] || b.subs[key])
    if (holder) return holder
    const id = routeKey(key, trackers)
    return (id ? boards[id] : null) ?? primary
  }
  const select = (key: string, origin: string | null = null): void => boardFor(key)?.select(key, origin)
  const value: Boards = useStable({
    trackers,
    error: list?.error ?? null,
    loading: list == null,
    boards,
    primary,
    ticketBoard: (ticketTracker ? boards[ticketTracker] : null) ?? primary,
    boardFor,
    select,
    pages,
    setPages,
    newSession: (key: string, epic: string | null) => cbRef.current.onNewSession(key, epic)
  })
  const ref = useRef(value)
  ref.current = value
  const cbRef = useRef(cb)
  cbRef.current = cb

  useEffect(() => {
    const offSel = window.board.onSelect((key) => ref.current.select(key))
    const offPage = window.jira.onPage((url) => cbRef.current.onOpenPage(url, null))
    return () => {
      offSel()
      offPage()
    }
  }, [])

  // Middle click on a card, a sub-task or a ticket link: a new tab for it, next to the others.
  useEffect(() => {
    const templates = (): string[] => ref.current.trackers.map((t) => t.issueUrl).filter(Boolean)
    const target = (e: MouseEvent): HTMLElement | null =>
      e.button === 1 && e.target instanceof Element ? e.target.closest<HTMLElement>('[data-ticket], [data-key], a[href]') : null
    const h = (e: MouseEvent): void => {
      const el = target(e)
      if (!el) return
      const key = el.dataset.ticket ?? el.dataset.key ?? keyInHref(el.getAttribute('href'), templates())
      if (!isTicketKey(key)) return
      e.preventDefault()
      e.stopPropagation()
      cbRef.current.onOpenTicketTab(key, el.closest<HTMLElement>('[data-pane]')?.dataset.pane ?? null)
    }
    const stopScroll = (e: MouseEvent): void => {
      const el = target(e)
      if (el && (el.dataset.ticket || el.dataset.key || keyInHref(el.getAttribute('href'), templates()))) e.preventDefault()
    }
    document.addEventListener('auxclick', h, true)
    document.addEventListener('mousedown', stopScroll, true)
    return () => {
      document.removeEventListener('auxclick', h, true)
      document.removeEventListener('mousedown', stopScroll, true)
    }
  }, [])

  // Links anywhere (descriptions, comments, panels, chat, Confluence itself): Confluence pages open in the sheet,
  // ticket links jump to the ticket. Ctrl/Cmd+click keeps the browser.
  useEffect(() => {
    const h = (e: MouseEvent): void => {
      if (e.ctrlKey || e.metaKey || e.button !== 0) return
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (!a) return
      const href = a.getAttribute('href')
      const origin = a.closest<HTMLElement>('[data-pane]')?.dataset.pane ?? null
      const { trackers: ts, boards: bs } = ref.current
      const wiki = ts.find((t) => t.capabilities.confluence && bs[t.id]?.snap && isConfluence(href, bs[t.id].snap!.site))
      if (wiki) {
        e.preventDefault()
        e.stopPropagation()
        cbRef.current.onOpenPage(new URL(href!, bs[wiki.id].snap!.site).href, origin)
        return
      }
      // Any ticket link of a tracker (chat, panels, descriptions, Confluence) opens the ticket pane.
      const key = keyInHref(href, ts.map((t) => t.issueUrl).filter(Boolean))
      if (key) {
        e.preventDefault()
        e.stopPropagation()
        ref.current.select(key, origin)
      }
    }
    document.addEventListener('click', h, true)
    return () => document.removeEventListener('click', h, true)
  }, [])

  return <BoardsCtx.Provider value={value}>{children}</BoardsCtx.Provider>
}

// Options made once: dnd-kit makes its sensors again whenever their options are new objects.
const POINTER = { activationConstraint: { distance: 5 } }
const KEYBOARD = {
  coordinateGetter: sortableKeyboardCoordinates,
  keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] }
}

/** One tracker's board. Renders `children` with it, so the next tracker's store sits inside. */
function TrackerStore({
  tracker,
  first,
  sessions,
  focusedTab,
  ticketTracker,
  onPicked,
  pages,
  onShowTicket,
  onDropTicket,
  children
}: Callbacks & {
  tracker: TrackerInfo
  first: boolean
  focusedTab: string | null
  ticketTracker: string | null
  /** A ticket of this board was picked: the plain ticket tab shows this board now. */
  onPicked: (tracker: string) => void
  pages: string[]
  children: (b: Board) => ReactNode
}) {
  const id = tracker.id
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [issues, setIssues] = useState<Record<string, Issue>>({})
  const [subs, setSubs] = useState<Record<string, Issue>>({})
  const [cols, setCols] = useState<Cols>({})
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [firstPaint, setFirstPaint] = useState(true)
  const [unread, setUnread] = useState<Record<string, Activity[]>>(() => {
    try {
      return JSON.parse(stored('unread', id, first) ?? '{}') as Record<string, Activity[]>
    } catch {
      return {}
    }
  })
  const [recentAct, setRecent] = useState<{ key: string; events: Activity[] } | null>(null)
  const [showBacklog, setShowBacklog] = useState(() => stored('backlog', id, first) !== '0')
  // A board's own choice, else the default from the settings, else collapse.
  const doneOf = useCallback((): DoneMode => {
    let v = stored('done', id, first)
    try {
      v ??= localStorage.getItem(DONE_DEFAULT)
    } catch {
      /* storage off */
    }
    return v === 'show' || v === 'fade' ? v : 'collapse'
  }, [id, first])
  const [doneMode, setDoneModeState] = useState<DoneMode>(doneOf)
  useEffect(() => {
    const follow = (): void => setDoneModeState(doneOf())
    addEventListener(DONE_DEFAULT_EVENT, follow)
    return () => removeEventListener(DONE_DEFAULT_EVENT, follow)
  }, [doneOf])
  /** Done columns unfolded by hand, by name, kept per board. */
  const [doneOpen, setDoneOpen] = useState<string[]>(() => {
    try {
      const v = JSON.parse(stored('doneOpen', id, first) ?? '[]') as unknown
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  })
  // A board pane, or a ticket pane showing one of this board's tickets, has the keyboard.
  const keysActive =
    focusedTab === boardTab(id, first) ||
    (focusedTab === TICKET && (ticketTracker ?? (first ? id : null)) === id) ||
    (isTicketTab(focusedTab) && (routeKey(focusedTab!.slice(TICKET_TAB.length), [tracker]) === id))

  const showBacklogRef = useRef(showBacklog)
  showBacklogRef.current = showBacklog
  const colsRef = useRef(cols)
  colsRef.current = cols
  const snapRef = useRef(snap)
  snapRef.current = snap
  const issuesRef = useRef(issues)
  issuesRef.current = issues
  const subsRef = useRef(subs)
  subsRef.current = subs
  const pendingRef = useRef(pending)
  pendingRef.current = pending
  const dragging = useRef(false)
  const queued = useRef<Snapshot | null>(null)
  const optimistic = useRef(new Map<string, number>())
  const origin = useRef<{ col: string; cols: Cols } | null>(null)
  const celebrateRef = useRef<(key: string) => void>(() => {})
  const selectRef = useRef<(key: string) => void>(() => {})
  const showTicketRef = useRef(onShowTicket)
  showTicketRef.current = onShowTicket
  const pickedRef = useRef(onPicked)
  pickedRef.current = onPicked
  const dropTicketRef = useRef(onDropTicket)
  dropTicketRef.current = onDropTicket
  const [drag] = useState(() => new Live<DragState>(NO_DRAG))
  const pointer = useRef<{ x: number; y: number } | null>(null)
  /** The board's scroll area, measured when a drag starts (reading it on every move forces a layout). */
  const area = useRef<DOMRect | null>(null)
  const paneOutside = (x: number, y: number): string | null => {
    // The dragged card itself is under the pointer: look through it.
    const el = document
      .elementsFromPoint(x, y)
      .map((e) => e.closest<HTMLElement>('[data-pane]'))
      .find((e): e is HTMLElement => !!e)
    // A board the pane keeps hidden behind another tab does not make it a board pane.
    if (!el || [...el.querySelectorAll('[data-board]')].some((b) => !b.closest('[data-tab-hidden]'))) return null
    return el.dataset.pane ?? null
  }
  // While a card is dragged: the pane outside the board under the pointer (it shows where the card goes).
  const trackPointer = useCallback((e: PointerEvent): void => {
    pointer.current = { x: e.clientX, y: e.clientY }
    const a = area.current
    const inside = a != null && e.clientX >= a.left && e.clientX <= a.right && e.clientY >= a.top && e.clientY <= a.bottom
    const pane = inside ? null : paneOutside(e.clientX, e.clientY)
    drag.set({ dropPane: pane })
    ticketDrag.set({ pane })
  }, [drag])
  useEffect(() => () => window.removeEventListener('pointermove', trackPointer), [trackPointer])
  /** Tickets that are not on my board but were opened (links, parents, panels): fetched once. */
  const [remote, setRemote] = useState<Record<string, Issue>>({})
  const [remoteIcons, setRemoteIcons] = useState<Record<string, string>>({})
  const remoteRef = useRef(remote)
  remoteRef.current = remote

  const applySnapshot = useCallback((s: Snapshot) => {
    if (dragging.current) {
      queued.current = s
      return
    }
    const list = s.issues.map((i) => {
      const target = optimistic.current.get(i.key)
      if (target == null) return i
      const c = s.columns[target]
      return { ...i, statusId: c.statusIds[0], statusName: c.name, statusCategory: categoryOf(c) }
    })
    setSnap(s)
    setIssues(Object.fromEntries(list.map((i) => [i.key, i])))
    setSubs((prev) =>
      Object.fromEntries(
        (s.subtasks ?? []).map((i) => {
          const p = prev[i.key]
          // Keep an optimistic status until the transition settles.
          return [
            i.key,
            p && optimistic.current.has(i.key) ? { ...i, statusId: p.statusId, statusName: p.statusName, statusCategory: p.statusCategory } : i
          ]
        })
      )
    )
    setCols(buildCols(s.columns, list, showBacklogRef.current, loadOrder(id, first)))
    setError(null)
  }, [id, first])

  // Boot: cached snapshot first (instant), then live data.
  useEffect(() => {
    let alive = true
    void window.board.boot(id).then((b) => {
      if (!alive) return
      if (b.snapshot) applySnapshot(b.snapshot)
      else if (b.error) setError(b.error)
    })
    const offS = window.board.onSnapshot((t, s) => t === id && applySnapshot(s))
    const offR = window.board.onRefreshing((t, busy) => t === id && setRefreshing(busy))
    const offA = window.board.onActivity((t, events) => {
      if (t !== id) return
      setUnread((u) => addActivity(u, events))
      if (!document.hasFocus()) return
      const byKey = new Map<string, Activity[]>()
      for (const e of events) byKey.set(e.key, [...(byKey.get(e.key) ?? []), e])
      ;[...byKey.entries()].slice(0, 3).forEach(([key, list]) => {
        const e = list[list.length - 1]
        toast(`${key} · ${e.who}`, {
          description: describeActivity(e),
          duration: 10_000,
          action: { label: 'Show', onClick: () => selectRef.current(key) }
        })
      })
    })
    return () => {
      alive = false
      offS()
      offR()
      offA()
    }
  }, [id, applySnapshot])

  useEffect(() => {
    if (!snap || !firstPaint) return
    const t = setTimeout(() => setFirstPaint(false), 1200)
    return () => clearTimeout(t)
  }, [snap, firstPaint])

  const toggleBacklog = useCallback(() => {
    const next = !showBacklogRef.current
    showBacklogRef.current = next
    setShowBacklog(next)
    store('backlog', id, next ? '1' : '0')
    const s = snapRef.current
    if (s) setCols(buildCols(s.columns, Object.values(issuesRef.current), next, loadOrder(id, first)))
  }, [id, first])

  const setDoneMode = useCallback((m: DoneMode) => {
    setDoneModeState(m)
    store('done', id, m)
  }, [id])
  const doneOpenRef = useRef(doneOpen)
  doneOpenRef.current = doneOpen
  const toggleDone = useCallback((name: string) => {
    const o = doneOpenRef.current
    const next = o.includes(name) ? o.filter((x) => x !== name) : [...o, name]
    doneOpenRef.current = next
    setDoneOpen(next)
    store('doneOpen', id, JSON.stringify(next))
  }, [id])

  const refresh = useCallback(() => {
    window.board.refresh(id).then(
      () => setError(null),
      (e: Error) => (snapRef.current ? toast.error('Refresh failed', { description: cleanErr(e) }) : setError(cleanErr(e)))
    )
  }, [id])

  const moveRef = useRef<(key: string, to: number) => void>(() => {})

  /** Optimistically move `key` to column `to`, then make it real in Jira; roll back on failure. */
  const commitMove = useCallback(async (key: string, to: number, rollback: Cols) => {
    const s = snapRef.current
    if (!s) return
    const col = s.columns[to]
    const before = issuesRef.current[key]
    const from = before ? s.columns.findIndex((c) => c.statusIds.includes(before.statusId)) : -1
    optimistic.current.set(key, to)
    setPending((p) => new Set(p).add(key))
    setIssues((p) => ({ ...p, [key]: { ...p[key], statusId: col.statusIds[0], statusName: col.name, statusCategory: categoryOf(col) } }))
    if (statusLook(col.name, col.category).kind === 'done') celebrateRef.current(key)
    const toastId = toast.loading(`${key} → ${col.name}`, { description: before?.summary })
    try {
      const updated = await window.board.transition(id, key, col.statusIds[0])
      setIssues((p) => ({ ...p, [key]: updated }))
      toast.success(`${key} → ${col.name}`, {
        id: toastId,
        description: before?.summary,
        duration: 8000,
        action: from >= 0 ? { label: 'Undo', onClick: () => moveRef.current(key, from) } : undefined
      })
    } catch (e) {
      if (before) setIssues((p) => ({ ...p, [key]: before }))
      setCols(rollback)
      toast.error(`${key} stays in ${before?.statusName ?? 'its column'}`, { id: toastId, description: cleanErr(e as Error) })
    } finally {
      optimistic.current.delete(key)
      setPending((p) => {
        const n = new Set(p)
        n.delete(key)
        return n
      })
    }
  }, [id])

  /** Move from anywhere but the board (detail, context menu, palette, undo): card goes to the top of the column. */
  const moveTo = useCallback(
    (key: string, to: number) => {
      const prev = colsRef.current
      const next: Cols = {}
      for (const [id, keys] of Object.entries(prev)) next[id] = keys.filter((k) => k !== key)
      next[colId(to)] = [key, ...(next[colId(to)] ?? [])]
      setCols(next)
      if (snapRef.current) saveOrder(id, snapRef.current.columns, next)
      void commitMove(key, to, prev)
    },
    [id, commitMove]
  )
  moveRef.current = moveTo

  /** Status change of a sub-task (lives in the ticket pane, not on the board). */
  const moveSub = useCallback(async (key: string, to: number, undo = true) => {
    const s = snapRef.current
    const before = subsRef.current[key]
    if (!s || !before) return
    const col = s.columns[to]
    const from = s.columns.findIndex((c) => c.statusIds.includes(before.statusId))
    optimistic.current.set(key, to)
    setPending((p) => new Set(p).add(key))
    setSubs((p) => ({ ...p, [key]: { ...p[key], statusId: col.statusIds[0], statusName: col.name, statusCategory: categoryOf(col) } }))
    const toastId = toast.loading(`${key} → ${col.name}`, { description: before.summary })
    try {
      const updated = await window.board.transition(id, key, col.statusIds[0])
      setSubs((p) => ({ ...p, [key]: updated }))
      toast.success(`${key} → ${col.name}`, {
        id: toastId,
        description: before.summary,
        duration: 8000,
        action: undo && from >= 0 ? { label: 'Undo', onClick: () => void moveSubRef.current(key, from, false) } : undefined
      })
    } catch (e) {
      setSubs((p) => ({ ...p, [key]: before }))
      toast.error(`${key} stays in ${before.statusName}`, { id: toastId, description: cleanErr(e as Error) })
    } finally {
      optimistic.current.delete(key)
      setPending((p) => {
        const n = new Set(p)
        n.delete(key)
        return n
      })
    }
  }, [id])
  const moveSubRef = useRef(moveSub)
  moveSubRef.current = moveSub

  const createSubtask = useCallback(async (parentKey: string, summary: string): Promise<boolean> => {
    try {
      const t = await window.board.createSubtask(id, parentKey, summary)
      setSubs((p) => ({ ...p, [t.key]: t }))
      toast.success(`${t.key} created`, { description: summary })
      return true
    } catch (e) {
      toast.error('Sub-task not created', { description: cleanErr(e as Error) })
      return false
    }
  }, [id])

  const assign = useCallback(async (key: string, accountId: string | null, name: string | null) => {
    try {
      const updated = await window.board.assign(id, key, accountId)
      if (issuesRef.current[key]) setIssues((p) => ({ ...p, [key]: updated }))
      else if (subsRef.current[key]) setSubs((p) => ({ ...p, [key]: updated }))
      else setRemote((p) => ({ ...p, [key]: updated }))
      toast.success(`${key} → ${name ?? 'nobody'}`)
    } catch (e) {
      toast.error(`${key} not assigned`, { description: cleanErr(e as Error) })
    }
  }, [id])
  const moveAny = useCallback((key: string, to: number) => (subsRef.current[key] ? void moveSub(key, to) : moveTo(key, to)), [moveSub, moveTo])

  // ---- focus ----
  const columns = useMemo(() => snap?.columns ?? [], [snap])
  const folds = useMemo(() => {
    const m: Record<string, Fold> = {}
    columns.forEach((c, i) => {
      m[colId(i)] = categoryOf(c) !== 'done' ? 'show' : doneMode !== 'collapse' ? doneMode : doneOpen.includes(c.name) ? 'open' : 'closed'
    })
    return m
  }, [columns, doneMode, doneOpen])
  const foldsRef = useRef(folds)
  foldsRef.current = folds
  const visible = useMemo(
    () =>
      Object.values(cols)
        .flat()
        .map((k) => issues[k])
        .filter(Boolean),
    [cols, issues]
  )
  const sprintIssues = useMemo(() => Object.values(issues).filter((i) => i.inSprint), [issues])
  const backlogCount = Object.values(issues).length - sprintIssues.length
  /** Ticket pane: the picked ticket, else the first ticket in progress, else the first sprint ticket. */
  const autoFocus = useMemo(() => {
    for (const kind of ['progress', 'review', 'planned'] as const) {
      const i = columns.findIndex((c) => statusLook(c.name, c.category).kind === kind)
      const k = i >= 0 ? cols[colId(i)]?.find((x) => issues[x]?.inSprint) : undefined
      if (k) return k
    }
    return visible[0]?.key ?? null
  }, [columns, cols, issues, visible])
  const focusKey = selected && (issues[selected] || subs[selected] || remote[selected]) ? selected : autoFocus
  const subsByParent = useMemo(() => {
    const m: Record<string, Issue[]> = {}
    for (const i of Object.values(subs)) if (i.parent) (m[i.parent.key] ??= []).push(i)
    return m
  }, [subs])
  const progress = useMemo(() => {
    const m: Record<string, { done: number; total: number }> = {}
    for (const [k, list] of Object.entries(subsByParent)) m[k] = { done: list.filter((i) => i.statusCategory === 'done').length, total: list.length }
    return m
  }, [subsByParent])
  const focusRef = useRef(focusKey)
  focusRef.current = focusKey

  useEffect(() => store('unread', id, JSON.stringify(unread)), [id, unread])

  // Looking at a ticket (window focused) reads its activity; keep it visible in the pane until I move on.
  useEffect(() => {
    const read = (): void => {
      const k = focusRef.current
      if (!k || !document.hasFocus()) return
      setUnread((u) => {
        if (u[k]) setRecent({ key: k, events: u[k] })
        return readTicket(u, k)
      })
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [focusKey, unread])
  useEffect(() => {
    setRecent((r) => (r && r.key !== focusKey ? null : r))
  }, [focusKey])

  /** Sessions per ticket key, most urgent first, archived ones left out; a sub-task's also show on its parent card. */
  const agentsByKey = useMemo(() => agentsByTicket(Object.values(sessions)), [sessions])
  const agentsOnCards = useMemo(() => agentsOnCardsOf(agentsByKey, (k) => subs[k]?.parent?.key), [agentsByKey, subs])
  const unreadCards = useMemo(() => unreadCardsOf(unread, (k) => subs[k]?.parent?.key), [unread, subs])
  const unreadCount = useMemo(() => unreadCountOf(cols, folds, unreadCards), [cols, folds, unreadCards])

  const select = useCallback((key: string, origin: string | null = null) => {
    setSelected(key)
    pickedRef.current(id)
    showTicketRef.current(origin)
    if (!issuesRef.current[key] && !subsRef.current[key] && !remoteRef.current[key])
      void window.board
        .issue(id, key)
        .then((r) => {
          setRemote((m) => ({ ...m, [key]: r.issue }))
          setRemoteIcons((m) => ({ ...m, ...r.icons }))
        })
        .catch((e: Error) => toast.error(`${key} not loaded`, { description: cleanErr(e) }))
    requestAnimationFrame(() => document.querySelector(`[data-key="${key}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }, [id])
  selectRef.current = select
  const openCard = useCallback((key: string) => {
    setSelected(key)
    pickedRef.current(id)
    // Settings → Board: the ticket over the board, the panel stays as it is.
    if (getPref('ticket.open') === 'popup') return openTicketPopup(id, key)
    showTicketRef.current(document.querySelector(`[data-key="${key}"]`)?.closest<HTMLElement>('[data-pane]')?.dataset.pane ?? null)
  }, [id])
  const copyKey = useCallback((key: string) => {
    window.larp.copy(key)
    toast(`${key} copied`)
  }, [])
  const knows = useCallback((k: string) => issuesRef.current[k] != null || subsRef.current[k] != null, [])
  const lookup = useCallback((k: string) => issuesRef.current[k] ?? subsRef.current[k], [])
  const openTicket = useCallback((k: string) => select(k), [select])
  /** A ticket for a tab of its own: from the board, else fetched once. */
  const ensure = useCallback((key: string) => {
    if (issuesRef.current[key] || subsRef.current[key] || remoteRef.current[key]) return
    void window.board
      .issue(id, key)
      .then((r) => {
        setRemote((m) => ({ ...m, [key]: r.issue }))
        setRemoteIcons((m) => ({ ...m, ...r.icons }))
      })
      .catch(() => {})
  }, [id])
  const issueFor = useCallback((key: string) => issues[key] ?? subs[key] ?? remote[key], [issues, subs, remote])

  // Keyboard on the board: arrows move the focus, 1–9 move the ticket, R refresh, B backlog, Esc unpin.
  useEffect(() => {
    if (!keysActive) return
    const h = (e: KeyboardEvent): void => {
      if (pages.length || document.querySelector('[role=dialog]')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof Element && e.target.closest('input,textarea,[role=menu],[contenteditable]')) return
      if (e.key === 'Escape' && !dragging.current) setSelected(null)
      else if (e.key.startsWith('Arrow') && !dragging.current) {
        // Folded columns show no cards, so the arrows skip them.
        const ids = Object.keys(colsRef.current).filter((id) => foldsRef.current[id] !== 'closed')
        const filled = ids.filter((id) => colsRef.current[id].length > 0)
        const sel = (focusRef.current && subsRef.current[focusRef.current]?.parent?.key) || focusRef.current
        const col = sel ? ids.find((id) => colsRef.current[id].includes(sel)) : undefined
        e.preventDefault()
        if (!sel || !col) {
          const first = filled[0] && colsRef.current[filled[0]][0]
          if (first) select(first)
          return
        }
        const list = colsRef.current[col]
        const i = list.indexOf(sel)
        let next: string | undefined
        if (e.key === 'ArrowUp') next = list[i - 1]
        else if (e.key === 'ArrowDown') next = list[i + 1]
        else {
          const target = colsRef.current[filled[filled.indexOf(col) + (e.key === 'ArrowRight' ? 1 : -1)]]
          if (target) next = target[Math.min(i, target.length - 1)]
        }
        if (next) select(next)
      } else if (/^[1-9]$/.test(e.key)) {
        const key = focusRef.current
        const to = Number(e.key) - 1
        const cs = snapRef.current?.columns ?? []
        if (!key || to >= cs.length) return
        const cur = subsRef.current[key] ?? issuesRef.current[key]
        if (!cur || cs[to].statusIds.includes(cur.statusId) || pendingRef.current.has(key)) return
        e.preventDefault()
        if (subsRef.current[key]) void moveSubRef.current(key, to)
        else moveRef.current(key, to)
      } else if (e.key === 'r') refresh()
      else if (e.key === 'b') toggleBacklog()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [keysActive, refresh, toggleBacklog, select, pages.length])

  // ---- drag & drop ----
  const sensors = useSensors(useSensor(PointerSensor, POINTER), useSensor(KeyboardSensor, KEYBOARD))
  /** The order on screen: the drag's while one runs, else the store's. */
  const liveCols = useCallback((): Cols => drag.get().cols ?? colsRef.current, [drag])
  const findCol = useCallback((id: UniqueIdentifier): string | null => {
    const s = String(id)
    if (s.startsWith('col:')) return s
    const cs = liveCols()
    return Object.keys(cs).find((c) => cs[c].includes(s)) ?? null
  }, [liveCols])
  const collision: CollisionDetection = useCallback((args) => {
    // Outside the board's columns nothing is a target: a card let go there must never change its status
    // (the nearest column would otherwise win). It may be handed to another pane instead.
    const p = args.pointerCoordinates
    const a = area.current
    if (!p || !a || p.x < a.left || p.x > a.right || p.y < a.top || p.y > a.bottom) return []
    // The column first, then only its cards: every rect dnd-kit hands over reads the scroll offsets again,
    // so testing all cards of the board on each move costs more than the rest of the move.
    const columns = args.droppableContainers.filter((c) => String(c.id).startsWith('col:'))
    const column =
      pointerWithin({ ...args, droppableContainers: columns })[0] ??
      rectIntersection({ ...args, droppableContainers: columns })[0] ??
      closestCenter({ ...args, droppableContainers: columns })[0]
    if (!column) return []
    const items = new Set(liveCols()[String(column.id)] ?? [])
    if (items.size === 0) return [column]
    const cards = args.droppableContainers.filter((c) => items.has(String(c.id)))
    const card = pointerWithin({ ...args, droppableContainers: cards })[0] ?? closestCenter({ ...args, droppableContainers: cards })[0]
    return [card ?? column]
  }, [liveCols])
  const endDrag = (): void => {
    markDragEnd()
    dragging.current = false
    origin.current = null
    window.removeEventListener('pointermove', trackPointer)
    // The drop pane stays until the next drag: the overlay reads it as the card leaves, and a card handed
    // to a pane must not fly back to its column first.
    drag.set({ ...NO_DRAG, dropPane: drag.get().dropPane })
    ticketDrag.set({ key: null, pane: null })
    document.body.style.cursor = ''
    const q = queued.current
    queued.current = null
    if (q) applySnapshot(q)
  }
  const dnd: Board['dnd'] = useStable({
    sensors,
    collision,
    state: drag,
    onDragStart: ({ active }) => {
      dragging.current = true
      const col = findCol(active.id)
      origin.current = col ? { col, cols: colsRef.current } : null
      area.current = document.querySelector(`[data-board="${id}"] main`)?.getBoundingClientRect() ?? null
      drag.set({ activeKey: String(active.id), overCol: col, originCol: col, cols: colsRef.current, dropPane: null })
      ticketDrag.set({ key: String(active.id), pane: null })
      window.addEventListener('pointermove', trackPointer)
      document.body.style.cursor = 'grabbing'
    },
    onDragOver: ({ active, over }) => {
      if (!over) return
      const from = findCol(active.id)
      const to = findCol(over.id)
      if (!from || !to) return
      if (from === to) {
        drag.set({ overCol: to })
        return
      }
      const prev = liveCols()
      const src = prev[from].filter((k) => k !== active.id)
      const dst = prev[to].filter((k) => k !== active.id)
      let idx = dst.length
      if (!String(over.id).startsWith('col:')) {
        const overIdx = dst.indexOf(String(over.id))
        const rect = active.rect.current.translated
        const below = rect ? rect.top > over.rect.top + over.rect.height / 2 : false
        idx = overIdx >= 0 ? overIdx + (below ? 1 : 0) : dst.length
      }
      dst.splice(idx, 0, String(active.id))
      // Only the two columns get new arrays: the other columns see the same ones and do not render.
      drag.set({ overCol: to, cols: { ...prev, [from]: src, [to]: dst } })
    },
    onDragEnd: ({ active, over }) => {
      const key = String(active.id)
      const start = origin.current
      const to = over ? findCol(over.id) : null
      if (!start || !to) {
        // Dropped outside the board, onto another pane: hand the ticket over (no flying back).
        const at = pointer.current
        const pane = at ? paneOutside(at.x, at.y) : null
        const r = active.rect.current.translated
        endDrag()
        if (pane) {
          if (r) flyTicket(key, issuesRef.current[key]?.summary ?? '', { left: r.left, top: r.top, width: r.width, height: r.height }, pane)
          dropTicketRef.current(key, pane, id)
        }
        return
      }
      let next = liveCols()
      const items = next[to]
      const a = items.indexOf(key)
      const o = items.indexOf(String(over!.id))
      if (a >= 0 && o >= 0 && a !== o) next = { ...next, [to]: arrayMove(items, a, o) }
      // The one store update of the drag; React renders it together with clearing the drag below.
      setCols(next)
      colsRef.current = next
      if (snapRef.current) saveOrder(id, snapRef.current.columns, next)
      if (to !== start.col) void commitMove(key, colIndex(to), start.cols)
      endDrag()
    },
    onDragCancel: endDrag
  })

  const focus = focusKey ? (issues[focusKey] ?? subs[focusKey] ?? remote[focusKey] ?? null) : null
  const focusIsSub = focus != null && subs[focus.key] != null
  const icons = useMemo(() => ({ ...(snap?.icons ?? NO_ICONS), ...remoteIcons }), [snap, remoteIcons])
  const actions: BoardActions = useMemo(
    () => ({
      tracker,
      columns,
      select,
      move: moveTo,
      openInJira: (k) => void window.board.browser(id, k),
      copyKey,
      archive: (k) =>
        void window.board.archive(id, k).then(
          () => toast.success(`${k} archived`),
          (e: Error) => toast.error(`${k} not archived`, { description: cleanErr(e) })
        )
    }),
    [id, tracker, columns, select, moveTo, copyKey]
  )
  const value: Board = {
    tracker,
    snap,
    error,
    refreshing,
    firstPaint,
    issues,
    subs,
    cols,
    columns,
    pending,
    selected,
    focusKey,
    focus,
    focusIsSub,
    boardSelected: focusIsSub ? (focus.parent?.key ?? null) : focusKey,
    subsByParent,
    progress,
    unread,
    unreadCards,
    unreadCount,
    recent: recentAct && focus && recentAct.key === focus.key ? recentAct.events : null,
    agentsByKey,
    agentsOnCards,
    sprintIssues,
    backlogCount,
    showBacklog,
    doneMode,
    setDoneMode,
    folds,
    toggleDone,
    knows,
    lookup,
    issueFor,
    ensure,
    select,
    unpin: () => setSelected(null),
    openCard,
    openTicket,
    moveTo,
    moveAny,
    createSubtask,
    assign,
    refresh,
    toggleBacklog,
    copyKey,
    dnd,
    celebrateRef,
    actions,
    icons
  }
  // The same board object while nothing in it changed: every board view and tab reads it, and the app renders
  // this store on every tab switch.
  const stable = useStable(value)
  return <>{children(stable)}</>
}

const NO_ICONS: Record<string, string> = {}
