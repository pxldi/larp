import { ClipboardCheck, Columns2, Compass, Inbox, KanbanSquare, Maximize2, MessageSquareText, Monitor, Moon, PanelLeft, PanelRight, Play, Plus, Power, Rows2, Settings, Smartphone, SquareArrowOutDownLeft, SquareArrowOutUpRight, SquareTerminal, Sun, Sunrise, Trash2, X } from 'lucide-react'
import { DAILY, EVENING } from '@/lib/layout'
import { useReviewCount, wantReviewFocus } from '@/lib/reviewqueue'
import { KEYS, keyText } from '@/lib/shortcuts'
import { useEffect, useState } from 'react'
import { agentOf, AGENT_SHORT } from '../../../../shared/agent-kind.mts'
import { APP_NAME } from '../../../../shared/brand.mts'
import type { SearchHit, Session } from '../../../../shared/protocol'
import type { InboxItem } from '../../../../shared/manager.mts'
import { StatusIcon } from './StatusIcon'
import { ZenIcon } from './ZenToggle'
import { toggleZen, usePref } from '@/lib/prefs'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut
} from '@/components/ui/command'
import { backgroundOf, base, groupOf } from '@/lib/session'
import { openSettings } from '../settings/store'
import { useBoards } from '../board/store'
import { navItems, navTabs } from '@/lib/nav.mts'
import { appNav } from '@/lib/webapp-nav.mts'
import { useWebApps } from '@/lib/webapps'
import { useExtensions } from '../extensions'
import type { SideTab } from '@/lib/sidepanel'
import { useSideTabs } from './side/SidePanel'

export interface PaletteProps {
  open: boolean
  onOpenChange: (o: boolean) => void
  sessions: Session[]
  title: (s: Session) => string | null
  hasPane: boolean
  onShow: (id: string) => void
  onShowBeside: (id: string, side: 'right' | 'bottom') => void
  onNew: () => void
  onSidebar: () => void
  onMaximize: () => void
  onClosePane: () => void
  onSplit: (side: 'right' | 'bottom') => void
  /** Close the focused pane's current tab; null when it has none. */
  onCloseTab: (() => void) | null
  onToggleView: () => void
  /** The focused pane's session, to end or resume it. */
  session: Session | null
  onEndSession: (s: Session) => void
  onResume: (id: string) => void
  /** Show one of the focused session's side panel views. */
  onSideView: (v: SideTab) => void
  /** The focused session's side panel, to open, close or pop out; null when the pane shows no session. */
  sidePanel: { open: boolean; popped: boolean; toggle: () => void; popOut: () => void; popIn: () => void } | null
  onTheme: (m: 'light' | 'dark' | 'system') => void
  /** Opens the focused session on claude.ai or in the Claude app, when it has a Remote Control link. */
  onRemote: (() => void) | null
  stopped: number
  onRemoveStopped: () => void
  /** Open a session at one of its messages (a search hit). */
  onReveal: (session: string, item: string) => void
  /** Every question and permission prompt waiting for me (shared/manager.mts inboxOf). */
  inbox: InboxItem[]
  /** Ask the manager for a brief; null while it is off or stopped. */
  onBrief: (() => void) | null
  /** The manager's name (Settings → Manager). */
  managerName: string | null
}

/** More words a view is found by. */
const SEARCH: Record<string, string> = {
  board: 'board kanban tickets columns',
  ticket: 'ticket issue details',
  office: 'office desks blobs who is doing what'
}

/** Ctrl+K: jump to a session or run an action, by typing. */
export function Palette(p: PaletteProps) {
  const all = useBoards()
  const x = useExtensions()
  const apps = useWebApps()
  const sideTabs = useSideTabs()
  const zen = usePref('zen')
  const review = useReviewCount()
  // The demo never writes trackers.json.
  const demo = all.trackers.some((t) => t.kind === 'demo')
  const run = (f: () => void) => () => {
    p.onOpenChange(false)
    f()
  }
  // Typing three letters or more also searches what was said in all sessions.
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  useEffect(() => {
    if (!p.open) setQ('')
  }, [p.open])
  useEffect(() => {
    const t = q.trim()
    if (t.length < 3) {
      setHits([])
      return
    }
    let alive = true
    const timer = setTimeout(() => void window.larp.search(t).then((h) => alive && setHits(h)), 180)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [q])
  const byId = new Map(p.sessions.map((s) => [s.id, s]))
  return (
    <CommandDialog
      open={p.open}
      onOpenChange={p.onOpenChange}
      title="Commands"
      description="Find a session or run a command"
      className="top-[16%] max-w-[620px] translate-y-0 rounded-2xl border-line-strong"
    >
      <CommandInput value={q} onValueChange={setQ} placeholder="Session, command, or words from a conversation …" />
      <CommandList>
        {!hits.length && <CommandEmpty>{q.trim().length >= 3 ? 'Nothing found, not in conversations either.' : 'Nothing found.'}</CommandEmpty>}
        {p.inbox.length > 0 && (
          <CommandGroup heading="Inbox">
            {p.inbox.map((it) => (
              <CommandItem key={`inbox:${it.id}`} value={`inbox waiting question permission ${it.name} ${it.title}`} onSelect={run(() => p.onShow(it.id))}>
                <StatusIcon group="attention" size={12} />
                <span className="shrink-0 font-medium whitespace-nowrap">{it.name}</span>
                <span className="min-w-0 truncate text-fg-3">{[it.title, it.detail].filter(Boolean).join(' · ')}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Sessions">
          {p.sessions.map((s) => (
            <CommandItem key={s.id} className="group" value={`${s.key ?? s.name} ${p.title(s) ?? ''} ${base(s.dir)}`} onSelect={run(() => p.onShow(s.id))}>
              <StatusIcon group={groupOf(s)} size={12} background={backgroundOf(s) > 0} />
              <span className={['font-medium whitespace-nowrap', s.key ? 'shrink-0' : 'min-w-0 truncate'].join(' ')}>
                {s.key ?? s.name}
              </span>
              <span className="min-w-0 shrink-[3] truncate text-fg-3">{p.title(s) ?? base(s.dir)}</span>
              <span className="ml-auto flex gap-0.5 opacity-0 group-data-[selected=true]:opacity-100">
                <button
                  aria-label="Open on the right"
                  onClick={(e) => {
                    e.stopPropagation()
                    run(() => p.onShowBeside(s.id, 'right'))()
                  }}
                  className="grid size-6 place-items-center rounded transition-colors hover:bg-surface"
                >
                  <Columns2 className="size-3" />
                </button>
                <button
                  aria-label="Open below"
                  onClick={(e) => {
                    e.stopPropagation()
                    run(() => p.onShowBeside(s.id, 'bottom'))()
                  }}
                  className="grid size-6 place-items-center rounded transition-colors hover:bg-surface"
                >
                  <Rows2 className="size-3" />
                </button>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
        {hits.length > 0 && (
          // The search answers a moment after the typing: the group fades in, the list's height follows (styles.css).
          // Typing is not a press, so in zen it is just there.
          <CommandGroup heading="In conversations" forceMount className={zen ? undefined : 'fade-in'}>
            {hits.map((h) => {
              const s = byId.get(h.session)
              if (!s) return null
              return (
                <CommandItem
                  key={`${h.session}:${h.item}`}
                  forceMount
                  value={`hit ${h.session} ${h.item}`}
                  onSelect={run(() => p.onReveal(h.session, h.item))}
                  className="items-start"
                >
                  {h.larp ? <Inbox className="mt-0.5" /> : <MessageSquareText className="mt-0.5" />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2 text-[11.5px] text-fg-3">
                      <span className="font-medium text-fg-2">{s.key ?? s.name}</span>
                      {h.larp ? APP_NAME : h.k === 'user' ? 'you' : AGENT_SHORT[agentOf(s)]}
                    </span>
                    <span className="line-clamp-2 text-[12.5px] leading-[1.45] text-fg">
                      <Mark text={h.snippet} q={q.trim()} />
                    </span>
                  </span>
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
        <CommandGroup heading="Actions">
          {p.onBrief && (
            <CommandItem value="manager brief status report what waits on me" onSelect={run(p.onBrief)}>
              <Compass /> Brief me ({p.managerName ?? 'manager'})
            </CommandItem>
          )}
          <CommandItem value="daily overview yesterday today plan priorities morning" onSelect={run(() => p.onShow(DAILY))}>
            <Sunrise /> Daily
          </CommandItem>
          <CommandItem value="review queue to review accept abnahme done work" onSelect={run(() => (p.onShow(DAILY), wantReviewFocus()))}>
            <ClipboardCheck /> Review{review ? ` (${review})` : ''}
          </CommandItem>
          <CommandItem value="end of day report evening feierabend summary cost done today" onSelect={run(() => p.onShow(EVENING))}>
            <Moon /> End of day
          </CommandItem>
          <CommandItem onSelect={run(p.onNew)}>
            <Plus /> New session <CommandShortcut>{keyText(KEYS.newSession)}</CommandShortcut>
          </CommandItem>
          {/* Every view, also those switched off in the sidebar: here they stay reachable. */}
          {navItems(x.panels, appNav(apps ?? [])).flatMap((n) =>
            navTabs(n, all.trackers).map(({ tab, label }) => (
              <CommandItem key={tab} value={`${label} ${SEARCH[n.id] ?? (n.id.startsWith('app:') ? 'web app' : '')} view`} onSelect={run(() => p.onShow(tab))}>
                <n.Icon /> {label}
              </CommandItem>
            ))
          )}
          <CommandItem onSelect={run(p.onSidebar)}>
            <PanelLeft /> Toggle sidebar <CommandShortcut>{keyText(KEYS.sidebar)}</CommandShortcut>
          </CommandItem>
          <CommandItem value="zen mode focus quiet greyscale calm" onSelect={run(() => toggleZen())}>
            <ZenIcon /> {zen ? 'Leave zen mode' : 'Zen mode'} <CommandShortcut>{keyText(KEYS.zen)}</CommandShortcut>
          </CommandItem>
          <CommandItem value="settings preferences setup agents accounts projects boards" onSelect={run(() => openSettings())}>
            <Settings /> Settings… <CommandShortcut>{keyText(KEYS.settings)}</CommandShortcut>
          </CommandItem>
          {!demo && (
            <CommandItem value="add board jira quest tracker" onSelect={run(() => openSettings('boards'))}>
              <KanbanSquare /> Add a board…
            </CommandItem>
          )}
          {p.stopped > 0 && (
            <CommandItem value="remove stopped sessions clean up" onSelect={run(p.onRemoveStopped)}>
              <Trash2 /> Remove {p.stopped} stopped session{p.stopped > 1 ? 's' : ''}
            </CommandItem>
          )}
          {p.hasPane && (
            <>
              <CommandItem onSelect={run(p.onMaximize)}>
                <Maximize2 /> Maximize / restore pane <CommandShortcut>{keyText(KEYS.maximize)}</CommandShortcut>
              </CommandItem>
              <CommandItem value="split right new pane" onSelect={run(() => p.onSplit('right'))}>
                <Columns2 /> Split right <CommandShortcut>{keyText(KEYS.splitRight)}</CommandShortcut>
              </CommandItem>
              <CommandItem value="split below down new pane" onSelect={run(() => p.onSplit('bottom'))}>
                <Rows2 /> Split below <CommandShortcut>{keyText(KEYS.splitDown)}</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(p.onToggleView)}>
                <SquareTerminal /> Chat / terminal view
              </CommandItem>
              {p.session &&
                sideTabs.filter((t) => !t.soon).map((t) => (
                  <CommandItem key={t.id} value={`side panel ${t.label}`} onSelect={run(() => p.onSideView(t.id))}>
                    <t.Icon /> Side panel: {t.label}
                    {t.keys && <CommandShortcut>{keyText(t.keys)}</CommandShortcut>}
                  </CommandItem>
                ))}
              {p.sidePanel &&
                (p.sidePanel.popped ? (
                  <CommandItem value="side panel back next to the chat pop in dock" onSelect={run(p.sidePanel.popIn)}>
                    <SquareArrowOutDownLeft /> Side panel: back next to the chat
                  </CommandItem>
                ) : (
                  <>
                    <CommandItem value={`side panel ${p.sidePanel.open ? 'close hide' : 'open show'}`} onSelect={run(p.sidePanel.toggle)}>
                      <PanelRight /> Side panel: {p.sidePanel.open ? 'close' : 'open'}
                    </CommandItem>
                    {p.sidePanel.open && (
                      <CommandItem value="side panel pop out into its own pane" onSelect={run(p.sidePanel.popOut)}>
                        <SquareArrowOutUpRight /> Side panel: pop out into its own pane
                      </CommandItem>
                    )}
                  </>
                ))}
              {p.onRemote && (
                <CommandItem value="remote control open in the claude app claude.ai phone" onSelect={run(p.onRemote)}>
                  <Smartphone /> Open in the Claude app (Remote Control)
                </CommandItem>
              )}
              {p.session?.running && (
                <CommandItem value="end session stop kill process" onSelect={run(() => p.onEndSession(p.session!))}>
                  <Power /> End session
                </CommandItem>
              )}
              {p.session && !p.session.running && (
                <CommandItem value="resume session start" onSelect={run(() => p.onResume(p.session!.id))}>
                  <Play /> Resume session
                </CommandItem>
              )}
              {p.onCloseTab && (
                <CommandItem value="close tab" onSelect={run(p.onCloseTab)}>
                  <X /> Close tab <CommandShortcut>{keyText(KEYS.closeTab)}</CommandShortcut>
                </CommandItem>
              )}
              <CommandItem onSelect={run(p.onClosePane)}>
                <X /> Close pane <CommandShortcut>{keyText(KEYS.closePane)}</CommandShortcut>
              </CommandItem>
            </>
          )}
        </CommandGroup>
        <CommandGroup heading="Theme">
          <CommandItem value="theme light" onSelect={run(() => p.onTheme('light'))}>
            <Sun /> Light
          </CommandItem>
          <CommandItem value="theme dark" onSelect={run(() => p.onTheme('dark'))}>
            <Moon /> Dark
          </CommandItem>
          <CommandItem value="theme system" onSelect={run(() => p.onTheme('system'))}>
            <Monitor /> System
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}

/** The snippet with the searched words highlighted. */
function Mark({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'))
  return (
    <>
      {parts.map((x, i) =>
        x.toLowerCase() === q.toLowerCase() ? (
          <mark key={i} className="rounded-[3px] bg-brand-soft px-0.5 text-fg">
            {x}
          </mark>
        ) : (
          x
        )
      )}
    </>
  )
}
