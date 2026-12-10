import {
  Activity,
  Bot,
  FileDiff,
  FileText,
  Globe,
  NotebookText,
  PanelLeftClose,
  PanelRightClose,
  Plus,
  SquareArrowOutDownLeft,
  SquareArrowOutUpRight,
  SquareTerminal,
  Workflow,
  X
} from 'lucide-react'
import { lazy, Suspense, useRef } from 'react'
import { Hint } from '@/components/ui/tooltip'
import type { Session } from '../../../../../shared/protocol'
import { setDragging } from '@/lib/terms'
import { KEYS } from '@/lib/shortcuts'
import { closeTab, setSide, showLauncher, SIDE_MIN, type SideState, type SideTab, useSide } from '@/lib/sidepanel'
import { BrowserTab } from './Browser'
import { Changes } from './Changes'
import { FilesTab } from './Files'
import { ForgeTab } from './Forge'
import { ReaderButton } from './Reader'
import { TasksBadge, TasksTab } from './Tasks'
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
  { id: 'agent', label: 'Agent', Icon: Bot, Body: AgentSideTab, Label: AgentTabLabel, hidden: true }
]

export const sideEntry = (id: SideTab): SideEntry => SIDE_TABS.find((t) => t.id === id) ?? SIDE_TABS[0]

/** Whether a view exists in this install: the vault only once its folder is set (Settings → Vault). */
const available = (id: SideTab, vault: string | null | undefined): boolean => id !== 'vault' || !!vault

/** The views the launcher, the tab strip and the palette offer. */
export function useSideTabs(): SideEntry[] {
  const vault = useVaultRoot()
  return SIDE_TABS.filter((t) => available(t.id, vault) && !t.hidden)
}

/**
 * The side panel of one session: a strip of its open tabs with a + for the launcher, and the pop-out button.
 * In the chat's pane (`docked`) it also has a close button; popped out, it lives in a pane of its own and has
 * a button to go back.
 */
export function SidePanel({
  s,
  state,
  ctx,
  docked,
  onPop,
  onClose,
  side = 'right'
}: {
  s: Session
  state: SideState
  ctx: SideCtx
  docked: boolean
  /** Which side of the chat it is docked on, for the close icon. */
  side?: 'left' | 'right'
  /** Docked: move into a pane of its own. Popped out: back next to the chat. */
  onPop: () => void
  onClose?: () => void
}) {
  const vault = useVaultRoot()
  const tabs = state.tabs.filter((id) => available(id, vault))
  const Body = state.tab && available(state.tab, vault) ? sideEntry(state.tab).Body : null
  return (
    <div data-side-panel={s.id} className="flex h-full min-h-0 min-w-0 flex-col bg-surface">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-line px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {tabs.map((id) => {
            const t = sideEntry(id)
            const on = state.tab === id
            return (
              <div
                key={id}
                data-side-tab={id}
                className={[
                  // Tabs shrink before they scroll: a strip that scrolled hid the last tab and the + behind its edge.
                  // Every tab has the same basis and the same content, active or not, so switching moves nothing.
                  'group/st @container/st relative flex h-7 max-w-[150px] min-w-[44px] shrink grow-0 basis-[150px] items-center overflow-hidden rounded-md transition-colors',
                  on ? 'bg-surface-2 text-fg' : 'text-fg-3 hover:bg-surface-2 hover:text-fg-2'
                ].join(' ')}
              >
                <Hint label={t.Label ? null : t.label} keys={t.keys}>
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
              </div>
            )
          })}
          <ReaderButton label="Open a view" onClick={() => showLauncher(s.id)} on={!state.tab}>
            <Plus size={13} />
          </ReaderButton>
        </div>
        <ReaderButton label={docked ? 'Pop out into its own pane' : 'Back next to the chat'} onClick={onPop}>
          {docked ? <SquareArrowOutUpRight size={12} /> : <SquareArrowOutDownLeft size={12} />}
        </ReaderButton>
        {onClose && (
          <ReaderButton label="Close panel" onClick={onClose}>
            {!docked ? <X size={12} /> : side === 'left' ? <PanelLeftClose size={12} /> : <PanelRightClose size={12} />}
          </ReaderButton>
        )}
      </div>
      <div className="relative min-h-0 flex-1">{Body ? <Body s={s} state={state} ctx={ctx} /> : <Launcher s={s} />}</div>
    </div>
  )
}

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
 */
export function DockedPanel({
  s,
  state,
  ctx,
  side,
  onPop
}: {
  s: Session
  state: SideState
  ctx: SideCtx
  side: 'left' | 'right'
  onPop: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const drag = (e: React.PointerEvent): void => {
    const el = box.current
    const parent = el?.parentElement
    if (!el || !parent) return
    e.preventDefault()
    const start = e.clientX
    const from = el.getBoundingClientRect().width
    const max = parent.getBoundingClientRect().width - 260
    let w = from
    setDragging(true)
    const move = (ev: PointerEvent): void => {
      const d = (ev.clientX - start) * (side === 'right' ? -1 : 1)
      w = Math.round(Math.max(SIDE_MIN, Math.min(max, from + d)))
      el.style.width = `${w}px`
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
  return (
    <>
      {side === 'right' && handle}
      <div ref={box} className="min-h-0 shrink-0" style={{ width: state.width, maxWidth: 'calc(100% - 260px)', minWidth: SIDE_MIN }}>
        <SidePanel s={s} state={state} ctx={ctx} docked side={side} onPop={onPop} onClose={() => setSide(s.id, () => ({ open: false }))} />
      </div>
      {side === 'left' && handle}
    </>
  )
}

/** The panel in a pane of its own (`@side:<id>`): the same state as the docked one, so it shows the same tabs. */
export function PoppedPanel({ s, ctx, onPopIn }: { s: Session; ctx: SideCtx; onPopIn: () => void }) {
  const state = useSide(s.id)
  return state ? <SidePanel s={s} state={state} ctx={ctx} docked={false} onPop={onPopIn} /> : null
}
