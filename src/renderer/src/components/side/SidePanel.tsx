import {
  Activity,
  Bot,
  FileDiff,
  FileText,
  Globe,
  NotebookText,
  Plus,
  ScrollText,
  SquareTerminal,
  Workflow,
  X
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Hint } from '@/components/ui/tooltip'
import type { Session } from '../../../../../shared/protocol'
import { setDragging } from '@/lib/terms'
import { KEYS } from '@/lib/shortcuts'
import { closeTab, setSide, showLauncher, type SideState, type SideTab, useSide } from '@/lib/sidepanel'
import { dockWidth, HANDLE, keptSide, SIDE_MIN, SLIDE } from '@/lib/sidedock.mts'
import { getPref, usePref } from '@/lib/prefs'
import { HIDDEN, Shown, ShownSignal, shownStore, useLetGo, useShown } from '@/lib/shown'
import { wakeIn } from '../dots/engine'
import { isMiddle } from '@/lib/firstprompt.mts'
import { layoutTransition } from '@/lib/zen.mts'
import { FADE, MOVE, quiet } from '@/lib/viewmotion.mts'
import { BrowserTab } from './Browser'
import { Changes } from './Changes'
import { FilesTab } from './Files'
import { ForgeTab } from './Forge'
import { ReaderButton } from './Reader'
import { TasksBadge, TasksTab } from './Tasks'
import { ManagerTab } from '../ManagerTab'
import { TerminalTab } from './Terminal'
import { useVaultRoot } from '@/lib/vault'
import { AgentSideTab, AgentTabLabel } from '../AgentView'

/** What a panel tab may need beyond its session: the other sessions and a way to the pane around it. */
export interface SideCtx {
  sessions: Record<string, Session>
  show: (id: string) => void
  /** Docked only: put the terminal in place of the chat. */
  toPaneTerminal?: () => void
  /** The pane already shows this session's terminal in place of the chat. */
  paneTerminal: boolean
}

export interface SideEntry {
  id: SideTab
  label: string
  Icon: typeof FileText
  /** The shortcut, as the launcher writes it. */
  keys?: string[]
  /** Listed but not there yet: why. */
  soon?: string
  Body: (p: { s: Session; state: SideState; ctx: SideCtx }) => React.ReactNode
  /** A count next to the tab's label. */
  Badge?: (p: { s: Session }) => React.ReactNode
  /** The label in the strip, when it depends on what the tab shows. */
  Label?: (p: { s: Session; state: SideState }) => React.ReactNode
  /** Opened from elsewhere only (a card, a list), never from the launcher. */
  hidden?: boolean
}

/** The vault tab is a chunk of its own: an install without a vault never loads it. */
const VaultTab = lazy(() => import('./Vault'))

/**
 * Everything the panel can show, in the launcher's order. Each entry brings its own icon, shortcut and body;
 * a new one plugs in here.
 */
export const SIDE_TABS: SideEntry[] = [
  { id: 'changes', label: 'Changes', Icon: FileDiff, keys: KEYS.sideChanges, Body: ({ s, state }) => <Changes s={s} state={state} /> },
  { id: 'forge', label: 'Forge', Icon: Workflow, Body: ({ s }) => <ForgeTab s={s} /> },
  { id: 'browser', label: 'Browser', Icon: Globe, keys: KEYS.sideBrowser, Body: BrowserTab },
  {
    id: 'files',
    label: 'Files',
    Icon: FileText,
    keys: KEYS.sideFiles,
    Body: FilesTab
  },
  { id: 'terminal', label: 'Terminal', Icon: SquareTerminal, keys: KEYS.sideTerminal, Body: TerminalTab },
  { id: 'tasks', label: 'Background tasks', Icon: Activity, Body: TasksTab, Badge: TasksBadge },
  {
    id: 'vault',
    label: 'Vault',
    Icon: NotebookText,
    Body: (p) => (
      <Suspense fallback={null}>
        <VaultTab {...p} />
      </Suspense>
    )
  },
  { id: 'agent', label: 'Agent', Icon: Bot, Body: AgentSideTab, Label: AgentTabLabel, hidden: true },
  // The manager's log and costs: opened from its pinned row, never from the launcher.
  { id: 'manager', label: 'Manager', Icon: ScrollText, Body: ({ s }) => <ManagerTab s={s} />, hidden: true }
]

export const sideEntry = (id: SideTab): SideEntry => SIDE_TABS.find((t) => t.id === id) ?? SIDE_TABS[0]

/** Whether a view exists in this install: the vault only once its folder is set (Settings → Vault). */
const available = (id: SideTab, vault: string | null | undefined): boolean => id !== 'vault' || !!vault

/** The views the launcher, the tab strip and the palette offer. */
export function useSideTabs(): SideEntry[] {
  const vault = useVaultRoot()
  return SIDE_TABS.filter((t) => available(t.id, vault) && !t.hidden)
}

/** A side tab coming and going; `custom` is whether it does so at once (zen, without the user's hand in it). */
const TAB_IN = {
  in: { opacity: 1, scale: 1 },
  out: (now: boolean) => (now ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.9, transition: FADE })
}

/**
 * The side panel of one session: a strip of its open tabs with a + for the launcher. Opening, closing and
 * popping it out are the pane header's buttons, docked or popped out.
 */
export function SidePanel({ s, state, ctx }: { s: Session; state: SideState; ctx: SideCtx }) {
  const vault = useVaultRoot()
  const tabs = state.tabs.filter((id) => available(id, vault))
  const shown = state.tab && available(state.tab, vault) ? state.tab : null
  const kept = useRef<SideTab[]>([])
  kept.current = keptSide(kept.current, shown, tabs)
  // A pane that keeps this panel's tab hidden (the session's tab, or the popped-out panel's) hides every view.
  const tabShown = useShown()
  const zen = usePref('zen')
  const still = quiet(zen)
  // The panel's first view is just there: it comes with the panel, which slides in on its own.
  const first = useRef(true)
  useEffect(() => void (first.current = false), [])
  return (
    <div data-side-panel={s.id} className="flex h-full min-h-0 min-w-0 flex-col bg-surface">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-line px-1.5">
        <div className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {/* Tabs open and close like the pane's own tabs: they fade and scale, the others slide aside. */}
          <AnimatePresence initial={false} mode="popLayout" custom={still}>
          {tabs.map((id) => {
            const t = sideEntry(id)
            const on = state.tab === id
            return (
              <motion.div
                key={id}
                layout="position"
                layoutDependency={tabs.join()}
                transition={layoutTransition(zen, MOVE)}
                // Zen: a tab the session opened or closed (not the user) is there or gone at once.
                custom={still}
                variants={TAB_IN}
                initial={still ? false : 'out'}
                animate="in"
                exit="out"
                data-side-tab={id}
                // As on the pane's tabs, the middle button closes on auxclick, once it is up: X11 pastes the primary
                // selection on release into whatever text field ends up under the pointer.
                onMouseDown={(e) => {
                  if (isMiddle(e)) e.preventDefault()
                }}
                onAuxClick={(e) => {
                  if (!isMiddle(e)) return
                  e.preventDefault()
                  closeTab(s.id, id)
                }}
                className={[
                  // Tabs shrink before they scroll: a strip that scrolled hid the last tab and the + behind its edge.
                  // Every tab has the same basis and the same content, active or not, so switching moves nothing.
                  'group/st @container/st relative flex h-7 max-w-[150px] min-w-[44px] shrink grow-0 basis-[150px] items-center overflow-hidden rounded-md transition-colors',
                  on ? 'bg-surface-2 text-fg' : 'text-fg-3 hover:bg-surface-2 hover:text-fg-2'
                ].join(' ')}
              >
                <Hint label={t.Label ? null : t.label} cut>
                <button
                  // Files again while it shows a file goes back to the tree.
                  onClick={() => setSide(s.id, (c) => (c.tab === id && id === 'files' ? { tree: true } : { tab: id }))}
                  className="flex h-7 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-2 text-[12px] font-medium"
                >
                  <t.Icon size={12} className="shrink-0" />
                  <span className="truncate">{t.Label ? <t.Label s={s} state={state} /> : t.label}</span>
                  {t.Badge && <t.Badge s={s} />}
                </button>
                </Hint>
                <button
                  aria-label={`Close ${t.label}`}
                  onClick={() => closeTab(s.id, id)}
                  className={[
                    // The close slot keeps its room on every tab; a tab too narrow for it drops it, active or not.
                    'mr-1 grid size-5 shrink-0 place-items-center rounded-md text-fg-3 transition-opacity hover:bg-[var(--border)] hover:text-fg focus-visible:opacity-100 @max-[88px]/st:hidden',
                    on ? 'opacity-70' : 'opacity-0 group-hover/st:opacity-100'
                  ].join(' ')}
                >
                  <X size={11} />
                </button>
              </motion.div>
            )
          })}
          <motion.span key="+" layout="position" layoutDependency={tabs.join()} transition={layoutTransition(zen, MOVE)} className="flex">
            <ReaderButton label="Open a view" onClick={() => showLauncher(s.id)} on={!state.tab}>
              <Plus size={13} />
            </ReaderButton>
          </motion.span>
          </AnimatePresence>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Every view that has shown stays mounted until its tab closes, in the launcher's order, so none moves in
            the document (a move would lose its scroll and take a terminal out of the page). */}
        {SIDE_TABS.filter((t) => kept.current.includes(t.id)).map((t) => (
          <SideView key={t.id} entry={t} s={s} state={state} ctx={ctx} active={t.id === shown} shown={tabShown && t.id === shown} first={first} />
        ))}
        {!shown && (
          <motion.div className="absolute inset-0" initial={first.current || still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={FADE}>
            <Launcher s={s} />
          </motion.div>
        )}
      </div>
    </div>
  )
}

/**
 * One view of the panel, kept mounted while its tab is open and hidden while another shows, as the pane keeps its
 * tabs (Panes.tsx SessionBody): it keeps its box and layout, so its scroll and everything in it, and paints
 * nothing. While hidden it does not render, and what runs in it holds still through `Shown` (polls, clocks, the
 * browser page's native view, the terminal). A switch fades the shown view in. Only in: a browser page is a native
 * view, and one on its way out would stay drawn over the next view.
 */
const SideView = memo(
  function SideView({
    entry,
    s,
    state,
    ctx,
    active,
    shown,
    first
  }: {
    entry: SideEntry
    s: Session
    state: SideState
    ctx: SideCtx
    /** The tab the panel shows. */
    active: boolean
    /** Shown, and the panel too (a pane can keep the panel's session tab, or the popped panel's tab, hidden). */
    shown: boolean
    /** The panel has just mounted: its first view comes with it and does not fade. */
    first: React.RefObject<boolean>
  }) {
    const box = useRef<HTMLDivElement>(null)
    // Polls and clocks hear a hide or a show through this, without rendering the view (lib/shown.ts).
    const [signal] = useState(() => shownStore(shown))
    useLayoutEffect(() => signal.set(shown), [signal, shown])
    useLetGo(box, active)
    useLayoutEffect(() => {
      const el = box.current
      if (!active || !el) return
      // Loaders in it left the frame loop while it was hidden.
      wakeIn(el)
      // Zen keeps it still unless I just picked the tab. Reduced motion keeps the fade, as motion does.
      if (first.current || quiet(getPref('zen'))) return
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE.duration * 1000, easing: 'ease-out' })
    }, [active, first])
    return (
      <div
        ref={box}
        data-side-view={entry.id}
        data-tab-hidden={active ? undefined : ''}
        className="absolute inset-0"
        style={active ? undefined : HIDDEN}
      >
        <Shown.Provider value={shown}>
          <ShownSignal.Provider value={signal}>
            <ViewBody entry={entry} s={s} state={state} ctx={ctx} active={active} />
          </ShownSignal.Provider>
        </Shown.Provider>
      </div>
    )
  },
  // A view that stays hidden does not render; it does once it shows, with the state as it is then.
  (prev, next) => {
    if (!prev.active && !next.active) return true
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (prev[k] !== next[k]) return false
    return true
  }
)

/**
 * The view itself. A switch changes only its wrapper: the view that hides does not render, and the one that
 * shows renders only when its session, the panel's state or the context changed while it was hidden. The
 * stored state is read afresh on every change (getSide), so it is compared by value, without the shown tab.
 */
const ViewBody = memo(
  function ViewBody({ entry, s, state, ctx }: { entry: SideEntry; s: Session; state: SideState; ctx: SideCtx; active: boolean }) {
    return <entry.Body s={s} state={state} ctx={ctx} />
  },
  (prev, next) => {
    if (!next.active) return true
    return prev.entry === next.entry && prev.s === next.s && prev.ctx === next.ctx && sameState(prev.state, next.state)
  }
)

/** The views do not read which tab shows: a switch alone leaves the state the same for them. */
const sameState = (a: SideState, b: SideState): boolean => a === b || JSON.stringify({ ...a, tab: null }) === JSON.stringify({ ...b, tab: null })

/** The panel with nothing chosen: every view it can show, with its shortcut. */
function Launcher({ s }: { s: Session }) {
  const views = useSideTabs()
  return (
    <div data-side-launcher className="grid h-full place-items-center overflow-y-auto p-4">
      <div className="w-full max-w-[300px]">
        {views.map((t) => (
          <button
            key={t.id}
            data-launch={t.id}
            disabled={!!t.soon}
            onClick={() => setSide(s.id, () => ({ tab: t.id }))}
            className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg disabled:cursor-default disabled:text-fg-3 disabled:hover:bg-transparent"
          >
            <t.Icon size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{t.label}</span>
            {t.soon ? (
              <span className="text-[11px] text-fg-3">{t.soon}</span>
            ) : (
              t.keys && (
                <span className="flex shrink-0 gap-0.5">
                  {t.keys.map((k) => (
                    <kbd
                      key={k}
                      className="grid h-5 min-w-5 place-items-center rounded border border-line bg-surface-2 px-1 font-sans text-[10.5px] text-fg-3"
                    >
                      {k}
                    </kbd>
                  ))}
                </span>
              )
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The panel docked beside the chat, with a handle to drag its width. Like the pane splits, dragging moves the
 * DOM directly and the width is stored on release.
 *
 * Opening and closing slide it in from the pane's edge (in Panes.tsx, under AnimatePresence with popLayout).
 * The chat takes its new width once, when the slide starts; only the panel moves after that, so the chat's
 * text wraps once and not every frame. While it slides, the panel carries `data-sliding`, and PageHost
 * (Browser.tsx) hides a browser page in it: a native view does not move with the transform, and the pane
 * would not clip it.
 */
export function DockedPanel({
  s,
  state,
  ctx,
  side,
  instant,
  ref
}: {
  s: Session
  state: SideState
  ctx: SideCtx
  side: 'left' | 'right'
  /** Appear or go without the slide (sidedock.mts dockInstant). On the way out, AnimatePresence's custom wins. */
  instant: boolean
  /** From AnimatePresence, which measures the panel to take it out of the layout as it leaves. */
  ref?: React.Ref<HTMLDivElement>
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const setBox = useCallback(
    (el: HTMLDivElement | null) => {
      box.current = el
      if (typeof ref === 'function') ref(el)
      else if (ref) ref.current = el
    },
    [ref]
  )
  const drag = (e: React.PointerEvent): void => {
    const el = box.current
    const parent = el?.parentElement
    if (!el || !parent) return
    e.preventDefault()
    const start = e.clientX
    const from = el.getBoundingClientRect().width - HANDLE
    const max = parent.getBoundingClientRect().width - 260
    let w = from
    setDragging(true)
    const move = (ev: PointerEvent): void => {
      const d = (ev.clientX - start) * (side === 'right' ? -1 : 1)
      w = Math.round(Math.max(SIDE_MIN, Math.min(max, from + d)))
      el.style.width = `${w + HANDLE}px`
    }
    const up = (): void => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      document.body.style.cursor = ''
      setDragging(false)
      setSide(s.id, () => ({ width: w }))
    }
    document.body.style.cursor = 'col-resize'
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }
  const handle = (
    <div onPointerDown={drag} className="group relative w-[7px] shrink-0 cursor-col-resize">
      <span className="absolute inset-y-2 left-[3px] w-px bg-line transition-colors group-hover:bg-brand/50 group-active:bg-brand" />
    </div>
  )
  const away = side === 'right' ? '100%' : '-100%'
  // Reduced motion skips the slide; starting from `away` would still show one frame without the panel.
  const still = !!useReducedMotionConfig()
  return (
    <motion.div
      ref={setBox}
      data-side-dock={side}
      className="flex min-h-0 shrink-0"
      style={{ width: dockWidth(state.width), maxWidth: `calc(100% - ${260 - HANDLE}px)`, minWidth: SIDE_MIN + HANDLE }}
      variants={{ away: (now: boolean) => ({ x: away, transition: now ? { duration: 0 } : SLIDE }), here: { x: 0, transition: SLIDE } }}
      custom={instant}
      initial={instant || still ? false : 'away'}
      animate="here"
      exit="away"
      onAnimationStart={() => box.current?.setAttribute('data-sliding', '')}
      onAnimationComplete={() => box.current?.removeAttribute('data-sliding')}
    >
      {side === 'right' && handle}
      <div className="min-h-0 min-w-0 flex-1">
        <SidePanel s={s} state={state} ctx={ctx} />
      </div>
      {side === 'left' && handle}
    </motion.div>
  )
}

/** The panel in a pane of its own (`@side:<id>`): the same state as the docked one, so it shows the same tabs. */
export function PoppedPanel({ s, ctx }: { s: Session; ctx: SideCtx }) {
  const state = useSide(s.id)
  return state ? <SidePanel s={s} state={state} ctx={ctx} /> : null
}
