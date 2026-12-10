// A subagent in the conversation: what it is (type, model, task), whether it still works, what it does
// right now, how long and how many tool calls it took; opened, its own conversation. The card keeps one
// height from start to end: each part is one line, and the activity line swaps its text in place.
import { Bot, ChevronRight, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { agentState } from '../../../../shared/chat.mts'
import type { TranscriptItem } from '../../../../shared/protocol'
import { modelLabel } from './ComposerMenus'
import { ActivityLoader } from './Activity'
import { clock } from './WorkingLine'
import { useShown } from '@/lib/shown'
import { Hint } from './ui/tooltip'
import { usePref } from '@/lib/prefs'

export type AgentInfo = Extract<TranscriptItem, { k: 'agent' }>

/** The first line of a result with its Markdown marks off, for the done card's activity line. */
const firstLine = (t: string): string =>
  t
    .split('\n')
    .map((l) => l.replace(/^\s*(#+|[-*+]|\d+[.)]|>)\s+/, '').replace(/[*_`]+/g, '').trim())
    .find((l) => l) ?? ''

export function AgentCard({
  sid,
  desc,
  type,
  info,
  result,
  launched,
  live,
  at,
  background,
  renderTranscript
}: {
  /** The session (for the subagent's own transcript). */
  sid: string
  desc: string
  type: string
  info: AgentInfo | undefined
  result: { ok: boolean; text: string } | undefined
  /** A background agent whose launch receipt came back (no result yet). */
  launched?: boolean
  /** The parent is still working (an Agent call without result is then running, not stuck). */
  live: boolean
  /** When Claude made the Agent call: the clock runs from here until the subagent's own transcript has a start. */
  at?: string
  /** "Run in background", shown while the agent runs in the foreground. */
  background?: React.ReactNode
  renderTranscript: (key: string) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  const state = agentState({ result, launched }, info, live)
  const running = state === 'run'
  const shown = useShown()
  // Zen: no ticking clock; the time shows once the agent is done.
  const zen = usePref('zen')
  useEffect(() => {
    if (!running || !shown || zen) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [running, shown, zen])
  const from = Date.parse(info?.startedAt ?? at ?? '')
  const to = running ? now : Date.parse(info?.lastAt ?? '')
  const took = Number.isFinite(from) && Number.isFinite(to) ? clock(to - from) : ''
  const bg = !!(info?.background || launched)
  const meta = [
    info?.type ?? type,
    info?.model ? (info.model.startsWith('claude-') ? modelLabel(info.model) : info.model) : null,
    info && info.tools > 0 ? `${info.tools} call${info.tools === 1 ? '' : 's'}` : null,
    bg ? 'background' : null
  ].filter(Boolean)
  // One line for what it does: the latest call while it runs, its answer once it is done.
  const line = running
    ? (info?.last ?? 'Starting…')
    : (result && firstLine(result.text)) || (state === 'error' ? 'Failed' : 'Finished')

  return (
    <div data-agent-card={state} data-zen-card className="overflow-hidden rounded-xl border border-line bg-surface">
      <button onClick={() => setOpen((o) => !o)} className="group flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-surface-hover">
        <span
          className={[
            'grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2 transition-colors',
            running ? 'text-fg-2' : 'text-fg-3'
          ].join(' ')}
        >
          <Bot size={13} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex h-6 items-center gap-2">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{desc || 'Subagent'}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11.5px] text-fg-3 tabular-nums">
              {running && live && !launched && !result && !info?.background && background}
              {/* The working line's dots for a subagent, small; they settle into a tick when it is done. */}
              {state === 'error' ? <X size={13} className="text-[var(--bad)]" /> : <ActivityLoader kind={running ? 'agent' : 'done'} size={14} quiet={running && bg} />}
              <span className="min-w-[3ch] text-right">{zen && running ? '' : took}</span>
              <ChevronRight size={13} className={['shrink-0 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
            </span>
          </span>
          <span data-zen-hide className="block h-4 truncate text-[11px] leading-4 text-fg-3">{meta.join(' · ')}</span>
          {/* Paths and answers are long and the card is narrow: the whole line on hover. */}
          <Hint label={line.length > 40 ? line : null} className="text-[11.5px]">
            <span className="relative mt-1 block h-[18px] overflow-hidden">
              <AnimatePresence initial={false}>
                <motion.span
                  key={line}
                  initial={zen ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={zen ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  className={[
                    'absolute inset-x-0 top-0 block truncate text-[12px] leading-[18px]',
                    running && info?.last ? 'shimmer text-fg-2' : state === 'error' ? 'text-[var(--bad-text)]' : 'text-fg-3'
                  ].join(' ')}
                >
                  {line}
                </motion.span>
              </AnimatePresence>
            </span>
          </Hint>
        </span>
      </button>
      {open && (
        <div className="border-t border-line">
          {info ? (
            <div>{renderTranscript(`${sid}/agent/${info.agentId}`)}</div>
          ) : null}
          {result && (
            <div className="border-t border-line px-3.5 py-2.5">
              <div className="mb-1 text-[11px] font-medium text-fg-3">Result</div>
              <pre className="max-h-64 overflow-y-auto font-sans text-[12.5px] leading-[1.5] whitespace-pre-wrap text-fg-2">{result.text}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
