// The manager in the sidebar (shared/manager.mts): its row pinned above the projects with its own icon, its proposal
// cards under it, and the inbox, every question and permission prompt across all sessions. The inbox is plain app
// data from the sessions and shows with the manager off too.
import { Gauge, Hourglass, Inbox, Moon, Pause, Pencil, Power, Play, Repeat, Settings, FileText, ScrollText, Zap } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { Session } from '../../../../shared/protocol'
import { inboxOf, type InboxItem, type Stuck } from '../../../../shared/manager.mts'
import { usePref } from '@/lib/prefs'
import { ago } from '@/lib/session'
import { layoutTransition } from '@/lib/zen.mts'
import { justDragged } from '@/lib/drag'
import { openSettings } from '../settings/store'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Hint } from '@/components/ui/tooltip'
import { Reveal, still } from './Reveal'
import { StatusIcon } from './StatusIcon'
import { ProposalCards } from './SessionTools'
import { ManagerGlyph } from './ManagerIcon'
import { AwayCard } from './ManagerTab'
import { showTab } from '@/lib/sidepanel'
import { DAILY, EVENING } from '@/lib/layout'
import { useReviewCount } from '@/lib/reviewqueue'
import { ReviewBadge, ReviewPinRow } from './ReviewQueue'

const clean = (e: Error): string => e.message.replace(/^Error invoking remote method '[\w-]+': (Error: )?/, '')

/** Ask the manager for a brief; it answers as its next turn. */
export function askBrief(): void {
  void window.larp.managerBrief().then(
    (r) => toast(r.queued ? 'Brief asked: the manager answers once its turn ends' : 'Brief asked', { duration: 4000 }),
    (e: Error) => toast.error('No brief', { description: clean(e) })
  )
}

/** The manager session: the one with the flag, unless it is put away (Settings → Manager off). */
export const managerOf = (sessions: Record<string, Session>): Session | null =>
  Object.values(sessions).find((s) => s.manager && !s.archived) ?? null

/** A count that scales in and out; in zen it is just there unless I just acted (still()). Reduced motion: MotionConfig. */
function Count({ n, zen }: { n: number; zen: boolean }) {
  const calm = still()
  return (
    <AnimatePresence initial={false}>
      {n > 0 && (
        <motion.span
          key="n"
          initial={calm ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          exit={calm ? undefined : { scale: 0 }}
          transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
          className={['ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-semibold tabular-nums', zen ? 'bg-line-strong text-fg-2' : 'bg-[var(--warn-text)] text-[var(--bg)]'].join(' ')}
        >
          {n}
        </motion.span>
      )}
    </AnimatePresence>
  )
}

/** Its log and costs: the session in front, its side panel on the manager's tab. */
function openLog(id: string, onShow: (id: string) => void): void {
  onShow(id)
  showTab(id, 'manager')
}

export function ManagerPin({
  manager,
  sessions,
  rail,
  active,
  onShow,
  onResume,
  onStop,
  onRename
}: {
  manager: Session | null
  sessions: Session[]
  rail: boolean
  active: boolean
  onShow: (id: string) => void
  onResume: (id: string) => void
  onStop: (s: Session) => void
  onRename: (s: Session) => void
}) {
  const zen = usePref('zen')
  const items = useMemo(() => inboxOf(sessions), [sessions])
  const [open, setOpen] = useState(true)
  const review = useReviewCount()
  if (!manager && !items.length && !review) return null
  return (
    <div data-manager-pin="" className="mb-2 border-b border-line/70 pb-2">
      {manager && (
        <ContextMenu modal={false}>
          <ContextMenuTrigger asChild>
            <div
              data-manager-row=""
              className={[
                'group flex h-8 w-full items-center gap-2.5 rounded-lg px-[13px] transition-colors hover:bg-surface-2',
                active ? 'bg-surface-2/80 text-fg' : 'text-fg-2'
              ].join(' ')}
            >
              <button onClick={() => !justDragged() && onShow(manager.id)} aria-label={rail ? manager.name : undefined} className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none">
                <ManagerGlyph s={manager} />
                <span data-rail-part="wide" aria-hidden={rail || undefined} className="truncate text-[12.5px] font-medium">
                  {manager.name}
                </span>
              </button>
              {!rail && (
                <button
                  data-manager-log=""
                  aria-label="Actions and costs"
                  onClick={() => openLog(manager.id, onShow)}
                  className="shrink-0 rounded-md p-1 text-fg-3 transition-colors hover:bg-line-strong hover:text-fg"
                >
                  <ScrollText size={12} />
                </button>
              )}
              {!rail && (
                <button
                  data-manager-daily=""
                  onClick={() => onShow(DAILY)}
                  className="relative -ml-2 shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-3 transition-colors hover:bg-line-strong hover:text-fg"
                >
                  Daily
                  <ReviewBadge n={review} />
                </button>
              )}
              {!rail && (
                <button
                  data-manager-evening=""
                  aria-label="End of day"
                  onClick={() => onShow(EVENING)}
                  className="-ml-2 shrink-0 rounded-md p-0.5 text-fg-3 transition-colors hover:bg-line-strong hover:text-fg"
                >
                  <Moon size={12} />
                </button>
              )}
              {!rail && (
                <button
                  data-manager-brief=""
                  onClick={askBrief}
                  disabled={!manager.running}
                  className="-ml-2 shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-3 transition-colors hover:bg-line-strong hover:text-fg disabled:opacity-40"
                >
                  Brief
                </button>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onSelect={askBrief} disabled={!manager.running}>
              <FileText /> Brief me
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => openLog(manager.id, onShow)}>
              <ScrollText /> Actions and costs
            </ContextMenuItem>
            {manager.running ? (
              <ContextMenuItem onSelect={() => onStop(manager)}>
                <Power /> End session
              </ContextMenuItem>
            ) : (
              <ContextMenuItem onSelect={() => onResume(manager.id)}>
                <Play /> Resume
              </ContextMenuItem>
            )}
            <ContextMenuItem onSelect={() => setTimeout(() => onRename(manager), 0)}>
              <Pencil /> Rename …
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => openSettings('manager')}>
              <Settings /> Manager settings …
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )}
      {manager && !rail && manager.auto && <AutoStrip manager={manager} />}
      {manager && !rail && <AwayCard manager={manager} />}
      {manager && !rail && !!manager.proposals?.length && <ProposalCards s={manager} />}
      {(!manager || rail) && <ReviewPinRow n={review} rail={rail} onShow={onShow} />}
      {items.length > 0 && (
        <>
          <button
            data-inbox=""
            onClick={() => (rail ? onShow(items[0].id) : setOpen((o) => !o))}
            aria-expanded={rail ? undefined : open}
            aria-label={rail ? `Inbox: ${items.length} waiting` : undefined}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-[13px] text-left text-fg-2 transition-colors hover:bg-surface-2"
          >
            <span className="relative shrink-0 text-fg-3">
              <Inbox size={14} />
              <span data-rail-part="rail" className="absolute -top-1 -right-1 size-2 rounded-full bg-[var(--warn-text)]" />
            </span>
            <span data-rail-part="wide" aria-hidden={rail || undefined} className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="text-[12.5px] font-medium">Inbox</span>
              <Count n={items.length} zen={zen} />
            </span>
          </button>
          {!rail && (
            <Reveal show={open}>
              <div data-inbox-list="" className="pb-1">
                <AnimatePresence initial={false}>
                  {items.map((it) => (
                    <InboxRow key={it.id} it={it} zen={zen} onShow={onShow} />
                  ))}
                </AnimatePresence>
              </div>
            </Reveal>
          )}
        </>
      )}
    </div>
  )
}

/**
 * At the Auto level: one wide Pause button under the manager's row that stops every Auto action at once (it holds
 * across restarts), and what holds Auto now (paused, or back to Suggest for today when its turns reached the budget).
 */
function AutoStrip({ manager }: { manager: Session }) {
  const a = manager.auto!
  const [busy, setBusy] = useState(false)
  const set = (paused: boolean): void => {
    setBusy(true)
    void window.larp
      .managerPause(paused)
      .then(
        () => toast(paused ? `${manager.name}: Auto paused` : `${manager.name}: Auto resumed`, { duration: 3000 }),
        (e: Error) => toast.error('Not changed', { description: clean(e) })
      )
      .finally(() => setBusy(false))
  }
  // The sidebar is narrow: the toast and the log say it falls back to Suggest and the amounts; the row says why.
  const line = a.paused ? 'Auto paused' : a.fallback ? 'Over budget' : 'Auto'
  return (
    <div data-auto-strip={a.paused ? 'paused' : a.fallback ? 'fallback' : 'on'} className="mt-1 mr-1 ml-[25px] flex items-center gap-2">
      <span className={['flex min-w-0 flex-1 items-center gap-1.5 text-[11px]', a.paused || a.fallback ? 'text-[var(--warn-text)]' : 'text-fg-3'].join(' ')}>
        <Zap size={11} className="shrink-0" />
        <span className="truncate">{line}</span>
      </span>
      <button
        data-auto-pause={a.paused ? 'resume' : 'pause'}
        disabled={busy}
        onClick={() => set(!a.paused)}
        className={[
          'flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-50',
          a.paused ? 'border-line bg-surface-2 text-fg hover:border-line-strong' : 'border-[var(--warn-text)] text-[var(--warn-text)] hover:bg-surface-2'
        ].join(' ')}
      >
        {a.paused ? <Play size={12} /> : <Pause size={12} />}
        {a.paused ? 'Resume' : 'Pause'}
      </button>
    </div>
  )
}

function InboxRow({ it, zen, onShow }: { it: InboxItem; zen: boolean; onShow: (id: string) => void }) {
  const calm = still()
  return (
    <motion.button
      layout="position"
      transition={layoutTransition(zen)}
      initial={calm ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={calm ? undefined : { opacity: 0 }}
      data-inbox-item={it.id}
      onClick={() => onShow(it.id)}
      className="flex w-full flex-col rounded-lg py-1 pr-[13px] pl-[31px] text-left transition-colors hover:bg-surface-2"
    >
      <span className="flex w-full min-w-0 items-center gap-1.5">
        <StatusIcon group="attention" size={10} />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-fg">{it.name}</span>
        <span className="shrink-0 text-[10.5px] text-fg-3 tabular-nums">{ago(it.at)}</span>
      </span>
      <span className="truncate pl-[16px] text-[11.5px] text-fg-2">{[it.title, it.detail].filter(Boolean).join(' · ')}</span>
    </motion.button>
  )
}

const STUCK_ICON = { quiet: Hourglass, errors: Repeat, context: Gauge }

/** A session the daemon judges stuck (shared/manager.mts stuckOf): a small mark on its row. Calm in zen, never gone. */
export function StuckMark({ stuck }: { stuck: Stuck }) {
  const zen = usePref('zen')
  const Icon = STUCK_ICON[stuck.k]
  return (
    <Hint label={`Looks stuck: ${stuck.text}`}>
      <span data-stuck={stuck.k} role="img" aria-label={`Looks stuck: ${stuck.text}`} className={['flex items-center', zen ? 'text-fg-3' : 'text-[var(--warn-text)]'].join(' ')}>
        <Icon size={11} />
      </span>
    </Hint>
  )
}
