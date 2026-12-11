// A subagent in the conversation: one card with what it is for, its state, how long it took and how many calls,
// and one line of what it does right now (or how it ended). Agents it started itself sit under it, one row each.
// A click opens its whole transcript in the side panel. The card keeps its height while the agent works: every
// part is one line, and the activity line swaps its text in place.
import { Ban, Check, ChevronRight, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useState } from 'react'
import { agentLine, agentMeta, agentStatus, type AgentCall, type AgentInfo, type AgentStatus } from '../../../../shared/agent-view.mts'
import { clock } from '../../../../shared/bg-panel.mts'
import { actedJustNow, openAgent, useNow, useZen } from '@/lib/agents'
import { useShown } from '@/lib/shown'
import { ActivityLoader } from './Activity'
import { modelLabel } from './ComposerMenus'

export type { AgentInfo }

const EASE = [0.2, 0, 0, 1] as const

/**
 * How a change the agent made by itself may move: in zen not at all, under reduced motion only by opacity. One
 * that follows my own click may still move in zen.
 */
function useMotionFor(): { still: boolean; reduced: boolean } {
  const zen = useZen()
  const reduced = !!useReducedMotionConfig()
  return { still: zen && !actedJustNow(), reduced }
}

/** The state as a mark: the working dots while it runs, then a tick, a stop or a cross. The marks cross-fade. */
/**
 * `small`, for the rows under a card, breathes one dot while it runs: a CSS animation of opacity and scale that the
 * compositor runs, where the dot grid writes 25 styles a frame. Four agents at work cost ~7 points of renderer CPU
 * with grids in the rows.
 */
export function AgentMark({ status, quiet = false, size = 14, small = false }: { status: AgentStatus; quiet?: boolean; size?: number; small?: boolean }) {
  const { still, reduced } = useMotionFor()
  const label = status === 'running' ? 'Running' : status === 'done' ? 'Done' : status === 'stopped' ? 'Stopped' : 'Failed'
  return (
    <span role="img" aria-label={label} data-agent-mark={status} className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      {/* `custom` hands the leaving mark today's zen state; its own props are from the render before. */}
      <AnimatePresence initial={false} custom={still}>
        <motion.span
          key={status}
          className="absolute inset-0 grid place-items-center"
          initial={still ? false : { opacity: 0, scale: reduced ? 1 : 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          variants={{ out: (now: boolean) => (now ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: reduced ? 1 : 0.6 }) }}
          exit="out"
          transition={{ duration: 0.22, ease: EASE }}
        >
          {status === 'running' ? (
            small ? (
              <span className="status-breathe rounded-full" style={{ width: 6, height: 6, background: 'var(--amber)', opacity: quiet ? 0.75 : 1 }} />
            ) : (
              <ActivityLoader kind="agent" size={size} quiet={quiet} />
            )
          ) : status === 'done' ? (
            <Check size={size - 1} className="text-fg-3" strokeWidth={2.2} />
          ) : status === 'stopped' ? (
            <Ban size={size - 3} className="text-fg-3" />
          ) : (
            <X size={size - 1} className="text-[var(--bad)]" strokeWidth={2.2} />
          )}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

/** One line that swaps its text in place: the old text fades up and out, the new one in, with no jump. */
export function SwapLine({ text, className = '', live = false }: { text: string; className?: string; live?: boolean }) {
  const { still, reduced } = useMotionFor()
  const rise = reduced ? 0 : 5
  return (
    <span data-agent-line className="relative block h-[18px] overflow-hidden">
      <AnimatePresence initial={false} custom={still}>
        <motion.span
          key={text}
          initial={still ? false : { opacity: 0, y: rise }}
          animate={{ opacity: 1, y: 0 }}
          variants={{ out: (now: boolean) => (now ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -rise }) }}
          exit="out"
          transition={{ duration: 0.24, ease: EASE }}
          className={['absolute inset-x-0 top-0 block truncate text-[12px] leading-[18px]', live ? 'shimmer' : '', className].join(' ')}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

/** How long it has run, ticking while it runs and the view shows. Zen hides a ticking clock. */
export function AgentClock({ from, to, running, className = '' }: { from: string | null | undefined; to: string | null | undefined; running: boolean; className?: string }) {
  const shown = useShown()
  const zen = useZen()
  const now = useNow(running && shown && !zen)
  const a = Date.parse(from ?? '')
  const b = running ? now : Date.parse(to ?? '')
  const text = Number.isFinite(a) && Number.isFinite(b) ? clock(Math.max(0, b - a)) : ''
  return (
    <span data-agent-clock data-zen-hide={running ? '' : undefined} className={['shrink-0 text-[11.5px] text-fg-3 tabular-nums', className].join(' ')}>
      {text}
    </span>
  )
}

const label = (m: string): string => (m.startsWith('claude-') ? modelLabel(m) : m)

/** A nested agent as one row under its parent's card, or in a list: mark, task, what it does, clock. */
export function AgentRow({ sid, info, indent = 0 }: { sid: string; info: AgentInfo; indent?: number }) {
  const status = agentStatus({}, info, false)
  return (
    <button
      data-agent-row={info.agentId}
      data-agent-state={status}
      onClick={(e) => {
        e.stopPropagation()
        openAgent(sid, info.agentId)
      }}
      className="flex w-full min-w-0 items-center gap-2 rounded-md py-1 pr-1.5 text-left transition-colors hover:bg-surface-2"
      style={{ paddingLeft: 6 + indent * 14 }}
    >
      <AgentMark status={status} size={12} quiet small />
      <span className="max-w-[45%] shrink-0 truncate text-[12px] text-fg-2">{info.description || info.type}</span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg-3">{agentLine(status, info)}</span>
      <AgentClock from={info.startedAt} to={info.lastAt} running={status === 'running'} className="text-[11px]" />
    </button>
  )
}

/** Agents this one started: rows while it runs; folded into one line once it is done, opened with a click. */
function Nested({ sid, list, parentDone }: { sid: string; list: { info: AgentInfo; depth: number }[]; parentDone: boolean }) {
  const [open, setOpen] = useState<boolean | null>(null)
  const { still, reduced } = useMotionFor()
  // Open while the parent works or one of them still runs; folded when all are through, unless I opened it.
  const anyRunning = list.some((c) => agentStatus({}, c.info, false) === 'running')
  const shownOpen = open ?? (!parentDone || anyRunning)
  const instant = still && open == null
  const running = list.filter((c) => agentStatus({}, c.info, false) === 'running').length
  return (
    <div data-agent-nested className="mt-1.5 border-t border-line pt-1">
      <button
        onClick={(e) => {
          e.stopPropagation()
          setOpen(!shownOpen)
        }}
        aria-expanded={shownOpen}
        className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[11.5px] text-fg-3 transition-colors hover:text-fg-2"
      >
        <ChevronRight size={12} className={['shrink-0 transition-transform duration-200', shownOpen ? 'rotate-90' : ''].join(' ')} />
        <span>
          {list.length} agent{list.length === 1 ? '' : 's'} of its own
          {running > 0 && <span data-zen-hide>{` · ${running} running`}</span>}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {shownOpen && (
          <motion.div
            key="rows"
            initial={instant ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={instant ? { height: 0, opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.26, ease: EASE }}
            className="overflow-hidden"
          >
            {list.map((c) => (
              <AgentRow key={c.info.agentId} sid={sid} info={c.info} indent={c.depth - 1} />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function AgentCard({
  sid,
  call,
  desc,
  type,
  info,
  nested = [],
  live,
  at,
  fresh = false,
  background
}: {
  /** The session (for the subagent's own transcript). */
  sid: string
  call: AgentCall
  desc: string
  type: string
  info: AgentInfo | undefined
  /** Agents it started, with their depth under it. */
  nested?: { info: AgentInfo; depth: number }[]
  /** The parent is still working (an Agent call without result is then running, not stuck). */
  live: boolean
  /** When Claude made the Agent call: the clock runs from here until the subagent's own transcript has a start. */
  at?: string
  /** It just came in: it opens up from nothing. */
  fresh?: boolean
  /** "Run in background", shown while the agent runs in the foreground. */
  background?: React.ReactNode
}) {
  const status = agentStatus(call, info, live)
  const running = status === 'running'
  const bg = !!(info?.background || call.launched)
  const { still, reduced } = useMotionFor()
  const meta = agentMeta(info?.type ?? type, info?.model, info?.tools ?? 0, label)
  const line = agentLine(status, info, call.result)
  const open = (): void => {
    if (info) openAgent(sid, info.agentId)
  }
  const body = (
    <div
      data-agent-card={status}
      data-zen-card
      role={info ? 'button' : undefined}
      tabIndex={info ? 0 : undefined}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          open()
        }
      }}
      className={[
        'group rounded-xl border bg-surface px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-inset',
        running ? 'border-line-strong' : 'border-line',
        info ? 'cursor-pointer hover:bg-surface-hover' : ''
      ].join(' ')}
    >
      <div className="flex items-start gap-2.5">
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2">
          <AgentMark status={status} quiet={running && bg} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex h-6 items-center gap-2">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{desc || 'Subagent'}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {running && live && !call.launched && !call.result && !info?.background && background && (
                <span onClick={(e) => e.stopPropagation()} className="contents">
                  {background}
                </span>
              )}
              <AgentClock from={info?.startedAt ?? at} to={info?.lastAt} running={running} />
            </span>
          </span>
          <span data-zen-hide className="block h-4 truncate text-[11px] leading-4 text-fg-3">
            {meta}
          </span>
          <span className="mt-1 block">
            <SwapLine
              text={line}
              live={running && !!info?.last}
              className={running ? 'text-fg-2' : status === 'failed' ? 'text-[var(--bad-text)]' : 'text-fg-3'}
            />
          </span>
        </span>
      </div>
      {nested.length > 0 && <Nested sid={sid} list={nested} parentDone={!running} />}
    </div>
  )
  if (!fresh || still) return body
  // A card that just came opens up from nothing, so the chat below it moves down instead of jumping.
  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      transition={{ height: { duration: reduced ? 0 : 0.28, ease: EASE }, opacity: { duration: 0.2, delay: reduced ? 0 : 0.06 } }}
      className="overflow-hidden"
    >
      {body}
    </motion.div>
  )
}
