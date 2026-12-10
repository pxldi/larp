import NumberFlow from '@number-flow/react'
import { usePref } from '@/lib/prefs'
import { Archive, CircleCheckBig, RotateCw } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useEffect, useState } from 'react'
import { useShown } from '@/lib/shown'
import type { Issue, Sprint } from '../../../../shared/board'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import type { DoneMode } from './store'
import { Hint, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const DAY = 86_400_000
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const rel = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

function ago(iso: string | undefined, now: number): string {
  if (!iso) return 'never'
  const s = Math.round((now - Date.parse(iso)) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return rel.format(-Math.round(s / 60), 'minute')
  return rel.format(-Math.round(s / 3600), 'hour')
}

export function Tip({ label, keys, children }: { label: string; keys?: string[]; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        {label}
        {keys && (
          <KbdGroup>
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </KbdGroup>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** Same chrome for every board pane: icon, title, then whatever the pane wants to show. */
export function PaneHeader({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-line px-4">
      <span className="text-fg-3">{icon}</span>
      <span className="text-[13px] font-semibold tracking-[-0.01em] text-fg">{title}</span>
      {children}
    </div>
  )
}

const SEG = { done: 'var(--ok)', active: 'var(--warn)', todo: 'var(--border-strong)' }

interface Props {
  sprint: Sprint | null
  /** Shown when there is no sprint (a kanban board such as QUEST's). */
  boardName?: string
  issues: Issue[]
  fetchedAt?: string
  refreshing: boolean
  onRefresh: () => void
  backlog: { count: number; shown: boolean; toggle: () => void }
  /** How done columns show; absent when the board has none. */
  done?: { mode: DoneMode; set: (m: DoneMode) => void }
}

const DONE_MODES: { mode: DoneMode; label: string }[] = [
  { mode: 'show', label: 'Show' },
  { mode: 'fade', label: 'Fade' },
  { mode: 'collapse', label: 'Collapse' }
]

/** Done columns: shown, faded, or folded into strips. */
function DoneSwitch({ mode, set }: { mode: DoneMode; set: (m: DoneMode) => void }) {
  return (
    <DropdownMenu>
      <Tip label="Done columns">
        <DropdownMenuTrigger asChild>
          <button
            aria-label={`Done columns: ${mode}`}
            className={[
              'grid size-7 place-items-center rounded-lg transition-colors hover:bg-surface-2 hover:text-fg',
              mode === 'show' ? 'text-fg-3' : 'text-fg-2'
            ].join(' ')}
          >
            <CircleCheckBig size={14} strokeWidth={2} className={mode === 'fade' ? 'opacity-50' : ''} />
          </button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuLabel>Done columns</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mode} onValueChange={(v) => set(v as DoneMode)}>
          {DONE_MODES.map((m) => (
            <DropdownMenuRadioItem key={m.mode} value={m.mode}>
              {m.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Top of the board pane: sprint, days left, progress against time, backlog switch, refresh. */
export function SprintBar(p: Props) {
  const showDates = usePref('board.header.dates')
  const showProgress = usePref('board.header.progress')
  const showCounts = usePref('board.header.counts')
  const showFetched = usePref('board.header.fetched')
  const zen = usePref('zen')
  const [now, setNow] = useState(Date.now())
  // A tab kept hidden does not tick; shown again, it reads the time at once.
  const shown = useShown()
  useEffect(() => {
    if (!shown) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 20_000)
    return () => clearInterval(t)
  }, [shown])

  const { sprint, issues } = p
  const total = issues.length || 1
  const done = issues.filter((i) => i.statusCategory === 'done').length
  const active = issues.filter((i) => i.statusCategory === 'indeterminate').length
  const todo = issues.length - done - active
  const points = issues.reduce((t, i) => t + (i.points ?? 0), 0)
  const start = sprint?.startDate ? Date.parse(sprint.startDate) : null
  const end = sprint?.endDate ? Date.parse(sprint.endDate) : null
  const left = end ? Math.ceil((end - now) / DAY) : null
  const elapsed = start && end ? Math.min(1, Math.max(0, (now - start) / (end - start))) : null

  return (
    <div className="@container/sprint flex h-11 shrink-0 items-center gap-4 border-b border-line px-4">
      <div className="flex min-w-0 items-center gap-2">
        {/* A narrow pane cuts the name and hides the dates: both on hover. */}
        <Hint label={start && end ? `${sprint?.name ?? (p.boardName || 'My sprint')} · ${fmt.format(start)} – ${fmt.format(end)}` : null} side="bottom">
          <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-fg">{sprint?.name ?? (p.boardName || 'My sprint')}</span>
        </Hint>
        {showDates && start && end && (
          <span className="hidden text-[11.5px] whitespace-nowrap text-fg-3 @[720px]/sprint:inline">
            {fmt.format(start)} – {fmt.format(end)}
          </span>
        )}
        {left != null && (
          <span
            data-zen-grey
            className={[
              'rounded-full border px-2 text-[11px] leading-[19px] font-medium whitespace-nowrap',
              left <= 1 ? 'border-[#e0962f]/40 bg-[#e0962f]/10 text-[#e0962f]' : 'border-line bg-surface-2 text-fg-2'
            ].join(' ')}
          >
            {left > 1 ? `${left} days left` : left === 1 ? '1 day left' : left === 0 ? 'ends today' : 'ended'}
          </span>
        )}
      </div>

      {issues.length > 0 && (showProgress || showCounts) && (
        <div className="hidden items-center gap-3.5 @[560px]/sprint:flex">
          {showProgress && (
          <Tip label={elapsed != null ? `Line = today (${Math.round(elapsed * 100)} % of the sprint gone)` : 'Sprint progress'}>
            <div className="relative flex h-[6px] w-36 gap-[3px]">
              {[
                { w: done / total, c: SEG.done },
                { w: active / total, c: SEG.active },
                { w: todo / total, c: SEG.todo }
              ].map((seg, i) => (
                <motion.div
                  key={i}
                  className="h-full basis-0 rounded-full"
                  style={{ background: seg.c }}
                  initial={zen ? false : { flexGrow: 0 }}
                  animate={{ flexGrow: seg.w }}
                  transition={zen ? { duration: 0 } : { type: 'spring', stiffness: 110, damping: 22, delay: 0.15 + i * 0.05 }}
                />
              ))}
              {elapsed != null && (
                <span
                  className="absolute -top-[4px] -bottom-[4px] w-[2px] rounded-full bg-fg/80"
                  style={{ left: `calc(${elapsed * 100}% - 1px)` }}
                />
              )}
            </div>
          </Tip>
          )}
          {showCounts && (
          <div className="hidden items-center gap-3 text-[11.5px] text-fg-3 @[860px]/sprint:flex">
            {[
              { v: active, l: 'in progress', c: SEG.active },
              { v: todo, l: 'open', c: '#8d93a5' },
              { v: done, l: 'done', c: SEG.done }
            ].map((x) => (
              <span key={x.l} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="size-1.5 rounded-full" style={{ background: x.c }} />
                <NumberFlow animated={!zen} value={x.v} className="font-medium text-fg-2 tabular-nums" />
                {x.l}
              </span>
            ))}
            {points > 0 && (
              <span className="whitespace-nowrap">
                <NumberFlow animated={!zen} value={points} className="font-medium text-fg-2 tabular-nums" /> SP
              </span>
            )}
          </div>
          )}
        </div>
      )}

      <div className="ml-auto flex items-center gap-1">
        {p.backlog.count > 0 && (
          <Tip label={p.backlog.shown ? 'Hide backlog' : 'Show backlog'} keys={['B']}>
            <button
              onClick={p.backlog.toggle}
              aria-pressed={p.backlog.shown}
              className={[
                'mr-1 flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors',
                p.backlog.shown
                  ? 'border-line-strong bg-surface-2 text-fg-2 hover:text-fg'
                  : 'border-line text-fg-3 hover:bg-surface-2 hover:text-fg-2'
              ].join(' ')}
            >
              <Archive size={13} strokeWidth={2} />
              Backlog
              <NumberFlow animated={!zen} value={p.backlog.count} className="tabular-nums text-fg-3" />
            </button>
          </Tip>
        )}
        {p.done && <DoneSwitch mode={p.done.mode} set={p.done.set} />}
        {/* As wide as "59 minutes ago" and right-aligned, so the buttons to its left stay put as it counts up. */}
        {showFetched && (
          <span className="hidden min-w-24 text-right text-[11.5px] whitespace-nowrap text-fg-3 @[480px]/sprint:inline">
            {p.refreshing ? 'refreshing …' : ago(p.fetchedAt, now)}
          </span>
        )}
        <Tip label="Refresh" keys={['R']}>
          <button
            onClick={p.onRefresh}
            aria-label="Refresh"
            className="grid size-7 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg active:scale-95"
          >
            <motion.span
              animate={p.refreshing && shown && !zen ? { rotate: 360 } : { rotate: 0 }}
              transition={p.refreshing && shown && !zen ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : { duration: zen ? 0 : 0.3 }}
              className="inline-flex"
            >
              <RotateCw size={14} strokeWidth={2} />
            </motion.span>
          </button>
        </Tip>
      </div>
    </div>
  )
}
