import { Hint } from '@/components/ui/tooltip'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Archive, ArrowUpRight, Copy, CornerDownRight, ListChecks, MessageSquareCode, PanelRight } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { memo, useContext, useSyncExternalStore } from 'react'
import { getPref, onPrefs, type PrefKey } from '@/lib/prefs'
import { useOpenCount } from '@/lib/reviews'
import type { AgentSession, Issue } from '../../../../shared/board'
import { AgentBadge } from './AgentBadge'
import { ForgeDot } from '../components/ForgeDot'
import { IconContext, useBoard } from './context'
import { epicColor, PriorityIcon, StatusIcon, statusLook, TypeIcon, UserAvatar } from './icons'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { toolName } from '../../../../shared/tracker-name.mts'

interface ViewProps {
  issue: Issue
  pending?: boolean
  lifted?: boolean
  ghost?: boolean
  selected?: boolean
  /** Sub-task progress of this card. */
  progress?: { done: number; total: number }
  /** Someone else changed or commented on it since I last looked. */
  unread?: boolean
  /** Claude Code sessions (LARP) for this ticket, most urgent first. */
  agents?: AgentSession[]
}

/** Little pie that fills as sub-tasks get done. */
export function ProgressPie({ done, total, size = 12 }: { done: number; total: number; size?: number }) {
  const r = 4.25
  const c = 2 * Math.PI * r
  const f = total ? done / total : 0
  const color = f === 1 ? 'var(--ok)' : 'var(--accent)'
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" className="-rotate-90">
      <circle cx="6" cy="6" r={r} fill="none" stroke="var(--border-strong)" strokeWidth="1.5" />
      <motion.circle
        cx="6"
        cy="6"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray={c}
        initial={false}
        animate={{ strokeDashoffset: c * (1 - f) }}
        transition={getPref('zen') ? { duration: 0 } : { type: 'spring', stiffness: 140, damping: 22 }}
      />
    </svg>
  )
}

/** What a card shows (Settings → Board), as one object every card shares until a card.* choice changes. */
const CARD = ['cover', 'typeIcon', 'key', 'unread', 'agents', 'points', 'priority', 'parent', 'labels', 'assignee', 'checklist', 'subtasks', 'lines'] as const
type CardPrefs = { [K in (typeof CARD)[number]]: ReturnType<typeof getPref<`card.${K}`>> }
let cardSnap: CardPrefs | null = null
const isCard = (k: PrefKey): boolean => k.startsWith('card.')
onPrefs((k) => isCard(k) && (cardSnap = null))
const cardPrefs = (): CardPrefs => (cardSnap ??= Object.fromEntries(CARD.map((k) => [k, getPref(`card.${k}`)])) as CardPrefs)
const useCardPrefs = (): CardPrefs => useSyncExternalStore((l) => onPrefs((k) => isCard(k) && l()), cardPrefs)
const CLAMP = ['line-clamp-1', 'line-clamp-2', 'line-clamp-3', 'line-clamp-4', 'line-clamp-5', 'line-clamp-6']

/** Pure card visual, shared by the board and the drag overlay. */
export const CardView = memo(function CardView({
  issue,
  pending,
  lifted,
  ghost,
  selected,
  progress,
  unread,
  agents
}: ViewProps) {
  const backlog = !issue.inSprint
  const icons = useContext(IconContext)
  const show = useCardPrefs()
  const cover = show.cover && issue.cover ? icons[issue.cover] : undefined
  const checklist = show.checklist ? issue.checklist : undefined
  if (!show.subtasks) progress = undefined
  const labels = issue.labels.slice(0, show.labels)
  const parent = show.parent ? issue.parent : null
  // Open review comments in the ticket's sessions: the same count as the Changes tab's review toggle.
  const reviewOpen = useOpenCount(show.agents && agents ? agents.map((a) => a.id) : [])
  return (
    <motion.div
      initial={false}
      animate={lifted ? { scale: 1.035, rotate: -1.2 } : { scale: 1, rotate: 0 }}
      transition={{ type: 'spring', stiffness: 520, damping: 30 }}
      className={[
        'group relative overflow-hidden rounded-[10px] border bg-surface px-3 pt-2.5 pb-2.5',
        'transition-[box-shadow,border-color,background-color,opacity,filter,translate] duration-150',
        lifted
          ? 'cursor-grabbing border-line-strong shadow-[var(--shadow-lift)]'
          : selected
            ? 'cursor-grab border-[var(--ring)] bg-surface-hover shadow-[0_0_0_3px_var(--accent-soft)]'
            : 'cursor-grab border-line shadow-[var(--shadow-card)] hover:-translate-y-px hover:border-line-strong hover:bg-surface-hover hover:shadow-[var(--shadow-hover)]',
        backlog && !lifted && !selected
          ? 'border-dashed opacity-55 saturate-50 hover:opacity-90 hover:saturate-100'
          : '',
        ghost ? 'opacity-0!' : ''
      ].join(' ')}
    >
      {cover && (
        <img
          src={cover}
          alt=""
          draggable={false}
          className="-mx-3 -mt-2.5 mb-2.5 block max-h-[140px] w-[calc(100%+1.5rem)] max-w-none border-b border-line object-cover"
        />
      )}
      <div className="flex items-center gap-1.5 text-[11.5px] text-fg-3">
        {show.typeIcon && <TypeIcon type={issue.type} url={issue.typeIcon} size={14} />}
        {show.key && <span className="shrink-0 font-mono text-[11px] font-medium tracking-tight whitespace-nowrap">{issue.key}</span>}
        <AnimatePresence>
          {show.unread && unread && (
            <Hint label="New since you last looked">
            <motion.span
              // Zen: the dot is there or not, without popping in (unread news is someone else's doing).
              initial={getPref('zen') ? false : { scale: 0 }}
              animate={{ scale: 1 }}
              exit={getPref('zen') ? undefined : { scale: 0 }}
              className="relative flex size-2"
            >
              <span className="absolute inset-0 animate-ping rounded-full bg-brand opacity-50" />
              <span className="relative size-2 rounded-full bg-brand" />
            </motion.span>
            </Hint>
          )}
        </AnimatePresence>
        {backlog && (
          <span className="rounded-[5px] bg-[var(--border)] px-1.5 text-[10px] leading-[16px] font-medium text-fg-3">
            Backlog
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5">
          {show.agents && agents && agents.length > 0 && <ForgeDot session={agents[0].id} size={6} />}
          {show.agents && agents && agents.length > 0 && (
            <AgentBadge
              session={agents[0]}
              count={agents.length}
              onOpen={() => void window.board.agentOpen(agents[0].id)}
            />
          )}
          {show.points && issue.points != null && (
            <span className="rounded-[5px] border border-line px-1.5 text-[10.5px] leading-[16px] font-medium tabular-nums text-fg-2">
              {issue.points}
            </span>
          )}
          {show.priority && issue.priority && issue.priority.toLowerCase() !== 'medium' && (
            <PriorityIcon priority={issue.priority} url={issue.priorityIcon} size={14} />
          )}
          {show.assignee && issue.assignee && (
            <Hint label={issue.mine ? `${issue.assignee} (you)` : issue.assignee}>
              <span className="inline-flex">
                <UserAvatar name={issue.assignee} url={issue.avatar} size={16} />
              </span>
            </Hint>
          )}
        </span>
      </div>
      <div className={`mt-1.5 ${CLAMP[Math.min(6, Math.max(1, show.lines)) - 1]} text-[13px] leading-[1.42] font-[520] tracking-[-0.006em] text-fg`}>
        {issue.summary}
      </div>
      {(parent || labels.length > 0 || progress || checklist || reviewOpen > 0) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {parent && issue.subtask && (
            <Hint label={`Sub-task of ${parent.key} · ${parent.summary}`}>
            <span
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-line px-2 py-[1px] text-[11px] text-fg-2"
            >
              <CornerDownRight size={11} className="shrink-0 text-fg-3" />
              <span className="shrink-0 font-mono text-[10.5px] text-fg-3">{parent.key}</span>
              <span className="truncate">{parent.summary}</span>
            </span>
            </Hint>
          )}
          {parent && !issue.subtask && (
            <Hint label={`${parent.key} · ${parent.summary}`}>
            <span
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line px-2 py-[1px] text-[11px] text-fg-2"
            >
              <span data-zen-grey className="size-[7px] shrink-0 rounded-full" style={{ background: epicColor(parent.key) }} />
              <span className="truncate">{parent.summary}</span>
            </span>
            </Hint>
          )}
          {reviewOpen > 0 && agents && (
            <Hint label="Open code review comments in this ticket's sessions · open in LARP">
              <span
                role="button"
                data-review-badge={reviewOpen}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  void window.board.agentOpen(agents[0].id)
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-brand-soft px-2 py-[1px] text-[11px] font-medium text-brand hover:brightness-95"
              >
                <MessageSquareCode size={11} className="shrink-0" />
                Review: {reviewOpen} open
              </span>
            </Hint>
          )}
          {labels.map((l) => (
            <span key={l} className="rounded-full border border-line px-2 py-[1px] text-[11px] text-fg-3">
              {l}
            </span>
          ))}
          {checklist && (
            <Hint label={`${checklist.done} of ${checklist.total} checklist items done`}>
            <span
              className={[
                'inline-flex items-center gap-1 text-[11px] font-medium tabular-nums',
                progress ? '' : 'ml-auto',
                checklist.done === checklist.total ? 'text-[var(--ok-text)]' : 'text-fg-3'
              ].join(' ')}
            >
              <ListChecks size={12} />
              {checklist.done}/{checklist.total}
            </span>
            </Hint>
          )}
          {progress && (
            <Hint label={`${progress.done} of ${progress.total} sub-tasks done`}>
            <span
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-fg-3"
            >
              <ProgressPie done={progress.done} total={progress.total} />
              {progress.done}/{progress.total}
            </span>
            </Hint>
          )}
        </div>
      )}
      {pending && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden">
          <div
            className="h-full w-full"
            style={{
              background: 'linear-gradient(90deg, transparent, var(--accent), transparent)',
              // Zen: a still line says it is saving; nothing sweeps.
              animation: getPref('zen') ? 'none' : 'pending-sweep 1s ease-in-out infinite'
            }}
          />
        </div>
      )}
    </motion.div>
  )
})

interface SortableProps {
  issue: Issue
  index: number
  pending: boolean
  firstPaint: boolean
  selected: boolean
  progress?: { done: number; total: number }
  unread?: boolean
  agents?: AgentSession[]
  onOpen: (key: string) => void
}

/**
 * A card on the board. dnd-kit renders every sortable card again whenever the card under the pointer
 * changes, so this part stays small: it holds the drag handle and the shift, and the card itself
 * (`CardBody`) only renders when its own props change.
 */
export const SortableCard = memo(function SortableCard({ onOpen, ...body }: SortableProps) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: body.issue.key })
  const key = body.issue.key
  return (
    <div
      ref={setNodeRef}
      data-key={key}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(key)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e)
        if (e.key === 'Enter' && !e.defaultPrevented) onOpen(key)
      }}
      onContextMenu={(e) => {
        // The menu key fires on the focused shell; the menu's trigger is the body inside it.
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        e.currentTarget
          .querySelector(':scope > [data-state]')
          ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }))
      }}
      className="relative rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
    >
      {isDragging && <div className="absolute inset-0 rounded-[10px] border border-dashed border-line-strong bg-brand-soft/40" />}
      {/* The index only staggers the first paint; later it would render the card on every shift in its column. */}
      <CardBody {...body} index={body.firstPaint ? body.index : 0} ghost={isDragging} />
    </div>
  )
})

const CardBody = memo(function CardBody({
  issue,
  index,
  pending,
  firstPaint,
  selected,
  ghost,
  progress,
  unread,
  agents
}: Omit<SortableProps, 'onOpen'> & { ghost: boolean }) {
  const board = useBoard()
  const tracker = board.tracker
  const current = board.columns.findIndex((c) => c.statusIds.includes(issue.statusId))

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <motion.div
          initial={firstPaint ? { opacity: 0, y: 8 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1], delay: firstPaint ? 0.06 + index * 0.035 : 0 }}
        >
          <CardView
            issue={issue}
            pending={pending}
            ghost={ghost}
            selected={selected}
            progress={progress}
            unread={unread}
            agents={agents}
          />
        </motion.div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuItem onSelect={() => board.select(issue.key)}>
          <PanelRight /> Show details
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => board.openInJira(issue.key)}>
          <ArrowUpRight /> Open in {toolName(tracker)}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => board.copyKey(issue.key)}>
          <Copy /> Copy key
          <ContextMenuShortcut className="font-mono">{issue.key}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <StatusIcon look={statusLook(issue.statusName, issue.statusCategory)} size={14} />
            Set status
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-44">
            {board.columns.map((c, i) => (
              <ContextMenuItem
                key={c.name}
                disabled={i === current || pending}
                onSelect={() => board.move(issue.key, i)}
              >
                <StatusIcon look={statusLook(c.name, c.category)} size={14} />
                {c.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        {tracker.capabilities.archive && !issue.subtask && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => board.archive(issue.key)}>
              <Archive /> Archive
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
})
