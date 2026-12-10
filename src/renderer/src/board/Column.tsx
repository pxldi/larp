import { Hint } from '@/components/ui/tooltip'
import { usePref } from '@/lib/prefs'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import NumberFlow from '@number-flow/react'
import { ChevronsRightLeft } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { memo, useMemo } from 'react'
import type { AgentSession, Issue, StatusCategory } from '../../../../shared/board'
import { SortableCard } from './Card'
import { StatusIcon, type StatusLook, statusLook } from './icons'
import { type DragState, type Fold, type Live, useLive } from './store'

const EMPTY: Record<StatusLook['kind'], string> = {
  proposed: 'Nothing proposed',
  hold: 'Nothing on hold',
  planned: 'Nothing planned',
  progress: 'Nothing in progress',
  review: 'Nothing in review',
  done: 'Nothing done yet'
}

interface Props {
  id: string
  /** The tracker's column id where the board shows live cursors (QUEST), as `data-col` for their anchors. */
  anchor?: string
  name: string
  category?: StatusCategory
  /** The store's order; a running drag (`drag`) shows its own. */
  keys: string[]
  issues: Record<string, Issue>
  pending: Set<string>
  drag: Live<DragState>
  /** Done columns: faded, or folded into a strip (`closed`) that unfolds on a click. */
  fold: Fold
  onFold: (name: string) => void
  firstPaint: boolean
  index: number
  selected: string | null
  progress: Record<string, { done: number; total: number }>
  unread: Record<string, boolean>
  agents: Record<string, AgentSession[]>
  onOpen: (key: string) => void
}

/** Memoised: during a drag only the columns whose cards or highlight change render again. */
export const Column = memo(function Column({
  id,
  anchor,
  name,
  category,
  keys: stored,
  issues,
  pending,
  drag,
  fold,
  onFold,
  firstPaint,
  index,
  selected,
  progress,
  unread,
  agents,
  onOpen
}: Props) {
  const { setNodeRef } = useDroppable({ id })
  const look = useMemo(() => statusLook(name, category), [name, category])
  const keys = useLive(drag, (d) => d.cols?.[id]) ?? stored
  const dragging = useLive(drag, (d) => d.activeKey != null)
  const showEmpty = usePref('board.emptyColumns')
  // Zen: counts change without rolling digits; the remote changes behind them are not mine.
  const zen = usePref('zen')
  const highlight = useLive(drag, (d) => d.activeKey != null && d.overCol === id && d.originCol !== id)
  const points = keys.reduce((s, k) => s + (issues[k]?.inSprint ? (issues[k].points ?? 0) : 0), 0)
  const sprintCount = keys.filter((k) => issues[k]?.inSprint).length
  const backlogCount = keys.length - sprintCount
  const zone = {
    background: highlight
      ? `color-mix(in oklab, ${look.color} 9%, var(--surface-2))`
      : dragging
        ? 'var(--surface-2)'
        : 'color-mix(in oklab, var(--surface-2) 55%, transparent)',
    boxShadow: highlight ? `inset 0 0 0 1px color-mix(in oklab, ${look.color} 45%, transparent)` : 'inset 0 0 0 1px transparent'
  }

  // Folded: a narrow strip with the name and the card count. It stays a drop target, so a card dropped
  // on it moves there; its cards are not mounted.
  // Empty columns can fold the same way (Settings → Board); a running drag opens them as drop targets.
  const emptyFold = !showEmpty && keys.length === 0 && !dragging
  if (fold === 'closed' || emptyFold)
    return (
      <section data-col={anchor} className="flex h-full w-10 flex-none flex-col">
        <div className="h-9" />
        <button
          ref={setNodeRef}
          onClick={() => !emptyFold && onFold(name)}
          aria-label={emptyFold ? `${name}, empty` : `Show ${name}, ${keys.length} cards`}
          className="flex flex-1 flex-col items-center gap-2.5 rounded-xl pt-2.5 text-fg-3 transition-[background-color,box-shadow,color] duration-200 hover:text-fg"
          style={zone}
        >
          <StatusIcon look={look} />
          <span className="text-[12px] tabular-nums">{keys.length}</span>
          <span className="text-[13px] font-semibold tracking-[-0.005em] text-fg [writing-mode:vertical-rl]">{name}</span>
        </button>
      </section>
    )

  return (
    <motion.section
      initial={firstPaint ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: firstPaint ? index * 0.04 : 0 }}
      className="flex h-full max-w-[380px] min-w-[164px] flex-1 basis-0 flex-col"
      data-col={anchor}
    >
      <header className="flex h-9 items-center gap-2 px-2.5">
        <StatusIcon look={look} />
        <span className="text-[13px] font-semibold tracking-[-0.005em] text-fg">{name}</span>
        <span className="flex items-center text-[12px] tabular-nums text-fg-3">
          <NumberFlow value={sprintCount} animated={!dragging && !zen} />
          <AnimatePresence initial={false}>
            {backlogCount > 0 && (
              <motion.span
                initial={{ opacity: 0, x: -4 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -4 }}
                className="ml-1 flex items-center text-fg-3/60"
              >
                +<NumberFlow value={backlogCount} animated={!dragging && !zen} />
              </motion.span>
            )}
          </AnimatePresence>
        </span>
        {points > 0 && (
          <span className="ml-auto flex items-center text-[11px] tabular-nums text-fg-3">
            <NumberFlow value={points} animated={!dragging && !zen} />
            &nbsp;SP
          </span>
        )}
        {fold === 'open' && (
          <Hint label={`Fold ${name}`}>
          <button
            onClick={() => onFold(name)}
            aria-label={`Fold ${name}`}
            className={[
              'grid size-6 place-items-center rounded-md text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg',
              points > 0 ? '' : 'ml-auto'
            ].join(' ')}
          >
            <ChevronsRightLeft size={13} />
          </button>
          </Hint>
        )}
      </header>

      <div
        ref={setNodeRef}
        data-well
        className="relative flex-1 overflow-y-auto rounded-xl p-1.5 transition-[background-color,box-shadow] duration-200"
        style={zone}
      >
        <SortableContext id={id} items={keys} strategy={verticalListSortingStrategy}>
          <div
            className={[
              'flex min-h-full flex-col gap-1.5',
              // Faded done cards come back to full strength under the pointer.
              fold === 'fade' ? '[&>[data-key]]:opacity-45 [&>[data-key]]:transition-opacity [&>[data-key]:focus-visible]:opacity-100 [&>[data-key]:hover]:opacity-100' : ''
            ].join(' ')}
          >
            {keys.map((k, i) =>
              issues[k] ? (
                <SortableCard
                  key={k}
                  issue={issues[k]}
                  index={i}
                  pending={pending.has(k)}
                  firstPaint={firstPaint}
                  selected={selected === k}
                  progress={progress[k]}
                  unread={unread[k]}
                  agents={agents[k]}
                  onOpen={onOpen}
                />
              ) : null
            )}
            <AnimatePresence>
              {keys.length === 0 && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className={[
                    'flex h-32 flex-col items-center justify-center gap-2.5 rounded-[10px] border border-dashed text-[12px] transition-colors duration-200',
                    dragging ? 'border-line-strong text-fg-2' : 'border-transparent text-fg-3/70'
                  ].join(' ')}
                >
                  <motion.span
                    animate={dragging ? { scale: 1.15, opacity: 1 } : { scale: 1, opacity: 0.5 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 22 }}
                    className="inline-flex"
                  >
                    <StatusIcon look={look} size={20} />
                  </motion.span>
                  {dragging ? `Drop into ${name}` : EMPTY[look.kind]}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </SortableContext>
      </div>
    </motion.section>
  )
})
