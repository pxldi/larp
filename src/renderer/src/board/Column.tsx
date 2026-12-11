import { Hint } from '@/components/ui/tooltip'
import { usePref } from '@/lib/prefs'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import NumberFlow from '@number-flow/react'
import { ChevronsRightLeft } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { memo, useEffect, useMemo, useRef } from 'react'
import { SLIDE } from '@/lib/sidedock.mts'
import { FADE, MOVE, quiet } from '@/lib/viewmotion.mts'
import type { AgentSession, Issue, StatusCategory } from '../../../../shared/board'
import { Fresh } from '@/components/Grow'
import { SortableCard } from './Card'
import { StatusIcon, type StatusLook, statusLook } from './icons'
import { type DragState, type Fold, type Live, useLive } from './store'

/** A column's width, open or folded into a strip; it slides between the two (Column). With units: motion writes a
 *  bare number for min-width as it is, and the browser drops it. */
const OPEN = { flexGrow: 1, minWidth: '164px', maxWidth: '380px' }
const STRIP = { flexGrow: 0, minWidth: '40px', maxWidth: '40px' }

/**
 * A card coming or going (a refresh, another user, a move from the menu); `custom` is whether it does so at once:
 * during a drag (dnd-kit moves the cards then), right after the drop, and in zen unless the user just acted.
 */
const CARD = {
  in: { opacity: 1, scale: 1, transition: FADE },
  out: (now: boolean) => (now ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.96, transition: FADE })
}
/** How long after a drop the cards still do not move on their own: dnd-kit plays its own drop. */
const SETTLE_MS = 400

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
  const folded = fold === 'closed' || emptyFold
  // Folding and unfolding slide the width (the side panel's slide) and fade the new content in. Reduced motion
  // and zen without the user's hand in it (a card that left the column) change at once.
  const still = !!useReducedMotionConfig()
  const instant = still || quiet(zen)
  const mounted = useRef(false)
  useEffect(() => void (mounted.current = true), [])
  // Cards: at once while dnd-kit moves them, and for a moment after the drop, which dnd-kit animates itself.
  const was = useRef(false)
  const dropped = useRef(-Infinity)
  if (was.current && !dragging) dropped.current = performance.now()
  was.current = dragging
  const cardsNow = dragging || performance.now() - dropped.current < SETTLE_MS || quiet(zen)
  const width = folded ? STRIP : OPEN
  const place = useMemo(() => new Map(stored.map((k, i) => [k, i])), [stored])

  return (
    <motion.section
      initial={firstPaint ? { opacity: 0, y: 10, ...width } : false}
      animate={{ opacity: 1, y: 0, ...width }}
      transition={{
        ...(instant ? { duration: 0 } : SLIDE),
        opacity: { duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: firstPaint ? index * 0.04 : 0 },
        y: { duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: firstPaint ? index * 0.04 : 0 }
      }}
      // One element folded or not, so the slide has something to run on; the content inside swaps.
      className="flex h-full basis-0 flex-col overflow-hidden"
      data-col={anchor}
    >
      <motion.div
        key={folded ? 'strip' : 'open'}
        initial={mounted.current && !quiet(zen) ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={FADE}
        className={['flex h-full flex-col', folded ? 'w-10' : 'w-full min-w-[164px]'].join(' ')}
      >
      {folded ? (
        <>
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
        </>
      ) : (
      <>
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

      <motion.div
        ref={setNodeRef}
        data-well
        layoutScroll
        className="relative flex-1 overflow-y-auto rounded-xl p-1.5 transition-[background-color,box-shadow] duration-200"
        style={zone}
      >
        <SortableContext id={id} items={keys} strategy={verticalListSortingStrategy}>
          <div
            className={[
              'flex min-h-full flex-col gap-1.5',
              // Faded done cards come back to full strength under the pointer.
              fold === 'fade' ? '[&>*>[data-key]]:opacity-45 [&>*>[data-key]]:transition-opacity [&>*>[data-key]:focus-visible]:opacity-100 [&>*>[data-key]:hover]:opacity-100' : ''
            ].join(' ')}
          >
            {/* A card that comes or goes fades, and the cards around it slide to their new places. They are
                measured only when their place in the stored order changes, never on a move of the drag. */}
            <AnimatePresence initial={false} mode="popLayout" custom={cardsNow}>
            {keys.map((k, i) =>
              issues[k] ? (
                <motion.div
                  key={k}
                  layout="position"
                  layoutDependency={place.get(k) ?? -1}
                  transition={{ layout: cardsNow ? { duration: 0 } : MOVE }}
                  custom={cardsNow}
                  variants={CARD}
                  initial={cardsNow ? false : 'out'}
                  animate="in"
                  exit="out"
                >
                <Fresh>
                <SortableCard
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
                </Fresh>
                </motion.div>
              ) : null
            )}
            </AnimatePresence>
            {/* In zen a column that empties on its own shows the note at once, without its fade. */}
            <AnimatePresence>
              {keys.length === 0 && (
                <motion.div
                  initial={quiet(zen) ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={quiet(zen) ? undefined : { opacity: 0 }}
                  className={[
                    'flex h-32 flex-col items-center justify-center gap-2.5 rounded-[10px] border border-dashed text-[12px] transition-colors duration-200',
                    dragging ? 'border-line-strong text-fg-2' : 'border-transparent text-fg-3/70'
                  ].join(' ')}
                >
                  <motion.span
                    initial={false}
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
      </motion.div>
      </>
      )}
      </motion.div>
    </motion.section>
  )
})
