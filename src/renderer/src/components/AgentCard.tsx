// A subagent in the conversation: what it is (type, model, task), whether it still works, what it does
// right now, how long and how many tool calls it took; opened, its own conversation.
import { Bot, Check, ChevronRight, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { agentState } from '../../../../shared/chat.mts'
import type { TranscriptItem } from '../../../../shared/protocol'
import { modelLabel } from './ComposerMenus'
import { MiniLoader } from './Activity'
import { Hint } from './ui/tooltip'

export type AgentInfo = Extract<TranscriptItem, { k: 'agent' }>

function span(from: string | null, to: string | null, now: number): string {
  if (!from) return ''
  const ms = (to ? Date.parse(to) : now) - Date.parse(from)
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

export function AgentCard({
  sid,
  desc,
  type,
  info,
  result,
  launched,
  live,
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
  /** "Run in background", shown while the agent runs in the foreground. */
  background?: React.ReactNode
  renderTranscript: (key: string) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  const state = agentState({ result, launched }, info, live)
  const running = state === 'run'
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [running])
  const took = info ? span(info.startedAt, running ? null : info.lastAt, now) : ''

  return (
    <div
      className={[
        'overflow-hidden rounded-xl border bg-surface transition-colors',
        running ? 'border-[var(--warn)]/40' : 'border-line'
      ].join(' ')}
    >
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-surface-2/50">
        <span
          className={[
            'mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg',
            running ? 'bg-[var(--warn)]/12 text-[var(--warn-text)]' : 'bg-surface-2 text-fg-3'
          ].join(' ')}
        >
          <Bot size={13} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{desc || 'Subagent'}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-fg-3 tabular-nums">
              {running && live && !launched && !result && !info?.background && background}
              {state === 'run' && <MiniLoader size={12} color="var(--warn)" />}
              {state === 'done' && <Check size={12} className="text-[var(--ok)]" />}
              {state === 'error' && <X size={12} className="text-[var(--bad)]" />}
              {took}
            </span>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-fg-3">
            <span className="rounded-md bg-surface-2 px-1.5 py-px font-mono text-[10.5px] text-fg-2">{info?.type ?? type}</span>
            {info?.model && <span>{info.model.startsWith('claude-') ? modelLabel(info.model) : info.model}</span>}
            {info && info.tools > 0 && <span>{info.tools} tool call{info.tools === 1 ? '' : 's'}</span>}
            {info?.background && <span>background</span>}
          </span>
          <AnimatePresence initial={false}>
            {running && info?.last && (
              <motion.span
                key={info.last}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-1 block"
              >
                {/* Paths are long and the card is narrow: the whole line on hover. */}
                <Hint label={info.last} className="font-mono text-[11px] break-all">
                  <span className="block truncate font-mono text-[11px] text-fg-2">{info.last}</span>
                </Hint>
              </motion.span>
            )}
          </AnimatePresence>
        </span>
        <ChevronRight size={13} className={['mt-1 shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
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
