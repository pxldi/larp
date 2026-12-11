// One CI job's log in the Forge tab: ANSI colours, search, a jump to the first error, and the tail while the job
// runs. GitHub serves a log only once its job is done; until then its steps show.
import { ArrowDown, ArrowLeft, ArrowUpRight, ChevronDown, ChevronUp, MessageSquareQuote, Search, TriangleAlert } from 'lucide-react'
import { type CSSProperties, Fragment, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ForgeJob, ForgePipeline, ForgeView } from '../../../../../shared/forge.mts'
import { ansiSpans, findAll, firstError, logLines, type Span, stripAnsi } from '../../../../../shared/forge-log.mts'
import type { Session } from '../../../../../shared/protocol'
import { openPage } from '@/lib/browser'
import { useJobLog, useJobs, useNow } from '@/lib/forge'
import { RUN_LOOK, RunIcon } from '../ForgeDot'
import { runTime, sendJob } from './Forge'
import { ReaderButton } from './Reader'

/** Lines drawn at most; a longer log shows its end. Search still looks at all of it. */
const SHOW_MAX = 20_000
/** Lines per block; a block off screen skips layout (content-visibility). */
const BLOCK = 400
const LINE_PX = 18

const color = (c: number | string | undefined): string | undefined => (c == null ? undefined : typeof c === 'number' ? `var(--a${c})` : c)

function spanStyle(s: Span): CSSProperties | undefined {
  if (!s.fg && s.fg !== 0 && !s.bg && s.bg !== 0 && !s.bold && !s.dim && !s.italic && !s.underline) return undefined
  return {
    color: color(s.fg),
    background: color(s.bg),
    fontWeight: s.bold ? 600 : undefined,
    opacity: s.dim ? 0.7 : undefined,
    fontStyle: s.italic ? 'italic' : undefined,
    textDecoration: s.underline ? 'underline' : undefined
  }
}

/** GitHub's workflow commands in a log line: a group header, a closing marker, an error or a warning. */
function command(plain: string): { kind: 'group' | 'end' | 'error' | 'warning' | null; text: string } {
  const m = /^##\[(group|endgroup|error|warning)\](.*)$/.exec(plain)
  if (!m) return { kind: null, text: plain }
  return { kind: m[1] === 'endgroup' ? 'end' : (m[1] as 'group' | 'error' | 'warning'), text: m[2] }
}

function LineBody({ raw, plain, hits, len, current }: { raw: string; plain: string; hits: number[]; len: number; current: number | null }) {
  const cmd = command(plain)
  if (hits.length) {
    // A line with a match shows plain, so the marks can sit on exact characters.
    const out: ReactNode[] = []
    let at = 0
    hits.forEach((h, k) => {
      out.push(plain.slice(at, h))
      out.push(
        <mark key={k} className={h === current ? 'forge-hit forge-hit-now' : 'forge-hit'} data-hit={h === current ? 'now' : ''}>
          {plain.slice(h, h + len)}
        </mark>
      )
      at = h + len
    })
    out.push(plain.slice(at))
    return <>{out}</>
  }
  if (cmd.kind === 'group') return <span className="font-semibold text-fg">▸ {cmd.text}</span>
  if (cmd.kind === 'end') return null
  if (cmd.kind === 'error') return <span className="text-[var(--bad-text)]">Error: {cmd.text}</span>
  if (cmd.kind === 'warning') return <span className="text-[var(--warn-text)]">Warning: {cmd.text}</span>
  return (
    <>
      {ansiSpans(raw).map((s, i) => (
        <span key={i} style={spanStyle(s)}>
          {s.text}
        </span>
      ))}
    </>
  )
}

export function JobLog({
  s,
  view,
  job: first,
  pipeline,
  tick,
  onBack,
  onAct
}: {
  s: Session
  view: ForgeView
  job: ForgeJob
  pipeline: ForgePipeline
  tick: number
  onBack: () => void
  onAct: () => void
}) {
  // The job as the forge says now: the one clicked may have finished since.
  const { jobs } = useJobs(s.id, pipeline.id, tick, pipeline.status)
  const job = jobs?.find((j) => j.id === first.id) ?? first
  const { log, error } = useJobLog(s.id, job.id, job.status)
  const now = useNow(job.status === 'running')
  const lines = useMemo(() => logLines(log?.text ?? ''), [log?.text])
  const plain = useMemo(() => lines.map(stripAnsi), [lines])
  const err = useMemo(() => firstError(plain), [plain])
  const base = Math.max(0, lines.length - SHOW_MAX)
  const [q, setQ] = useState('')
  const hits = useMemo(() => findAll(plain, q).filter((h) => h.line >= base), [plain, q, base])
  const [cur, setCur] = useState(0)
  const [flash, setFlash] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [following, setFollowing] = useState(true)
  const scrollTo = (line: number): void => {
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)
    if (!el) return
    stick.current = false
    el.scrollIntoView({ block: 'center' })
  }
  // A new search starts at its first match.
  useEffect(() => setCur(0), [q])
  useEffect(() => {
    const h = hits[cur]
    if (h) scrollTo(h.line)
  }, [cur, hits])
  // The tail: while the reader stays at the end, new lines keep it there.
  useLayoutEffect(() => {
    const el = box.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [lines.length])
  const byLine = useMemo(() => {
    const m = new Map<number, number[]>()
    for (const h of hits) m.set(h.line, [...(m.get(h.line) ?? []), h.at])
    return m
  }, [hits])
  const now_ = hits[cur]
  const step = (d: number): void => {
    if (hits.length) setCur((c) => (c + d + hits.length) % hits.length)
  }
  const failed = job.status === 'failed'
  const time = runTime(job, now)
  const blocks: number[] = []
  for (let i = base; i < lines.length; i += BLOCK) blocks.push(i)
  return (
    <div data-forge-log={job.id} className="relative flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-1.5">
        <ReaderButton label="Back to the pipelines" onClick={onBack}>
          <ArrowLeft size={13} />
        </ReaderButton>
        <RunIcon status={job.status} size={15} />
        <div className="min-w-0 flex-1 truncate text-[12px]">
          <span className="font-medium text-fg">{job.name}</span>
          <span className="text-fg-3">
            {job.stage ? ` · ${job.stage}` : ''} · #{pipeline.number ?? pipeline.id} · {RUN_LOOK[job.status].label}
            {time ? ` · ${time}` : ''}
          </span>
        </div>
        {log && !log.done && !log.pending && (
          <span data-forge-tail className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--blue)]/12 px-1.5 text-[10.5px] leading-[18px] font-semibold text-[var(--blue)]">
            <span className="size-1.5 rounded-full bg-[var(--blue)] motion-app motion-safe:animate-pulse" /> Live
          </span>
        )}
        <ReaderButton label="Open in the panel’s browser" onClick={() => openPage(s.id, job.url)}>
          <ArrowUpRight size={12} />
        </ReaderButton>
      </div>
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line px-2">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 focus-within:ring-[3px] focus-within:ring-[var(--ring)]">
          <Search size={12} className="shrink-0 text-fg-3" />
          <input
            data-forge-search
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                step(e.shiftKey ? -1 : 1)
              } else if (e.key === 'Escape') setQ('')
            }}
            placeholder="Search the log"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-3"
          />
          {q && (
            <span data-forge-hits className="shrink-0 text-[11px] text-fg-3 tabular-nums">
              {hits.length ? `${cur + 1}/${hits.length}` : '0'}
            </span>
          )}
        </div>
        <ReaderButton label="Previous match (Shift+Enter)" onClick={() => step(-1)}>
          <ChevronUp size={13} />
        </ReaderButton>
        <ReaderButton label="Next match (Enter)" onClick={() => step(1)}>
          <ChevronDown size={13} />
        </ReaderButton>
        <span className="mx-0.5 h-4 w-px bg-line-strong" />
        <button
          data-forge-first-error
          disabled={err < base}
          onClick={() => {
            scrollTo(err)
            setFlash(err)
          }}
          className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
        >
          <TriangleAlert size={12} /> First error
        </button>
        {failed && (
          <button
            data-forge-send
            onClick={() => void sendJob(s, view, job, pipeline, log?.text)}
            className="flex h-7 shrink-0 items-center gap-1 rounded-lg bg-brand px-2 text-[12px] font-medium text-on-brand transition-opacity hover:opacity-90"
          >
            <MessageSquareQuote size={12} /> Send to session
          </button>
        )}
      </div>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          if (stick.current !== following) setFollowing(stick.current)
        }}
        className="ansi relative min-h-0 flex-1 overflow-auto bg-surface-2/60 py-2 font-mono text-[11.5px] leading-[18px] text-fg-2"
      >
        {error && <div className="px-3 text-[var(--bad-text)]">{error}</div>}
        {!log && !error && <div className="px-3 text-fg-3">Reading the log…</div>}
        {log?.pending && (
          <div className="px-3 pb-2 font-sans text-[12px] text-fg-3">
            {log.pending}
            {job.steps && job.steps.length > 0 && (
              <div className="mt-2 space-y-1">
                {job.steps.map((st) => (
                  <div key={st.number} className="flex items-center gap-2 text-fg-2">
                    <RunIcon status={st.status} size={13} />
                    <span className="truncate">{st.name}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {(log?.cut ?? 0) > 0 || base > 0 ? (
          <div className="px-3 pb-1 font-sans text-[11px] text-fg-3">The start of this log is left out: it shows its last {(lines.length - base).toLocaleString()} lines.</div>
        ) : null}
        {blocks.map((b) => (
          <div key={b} style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${Math.min(BLOCK, lines.length - b) * LINE_PX}px` }}>
            {lines.slice(b, b + BLOCK).map((raw, k) => {
              const i = b + k
              const h = byLine.get(i) ?? []
              return (
                <Fragment key={i}>
                  <div data-line={i} data-err={i === err ? '' : undefined} className={['flex px-2', i === flash ? 'forge-flash' : ''].join(' ')}>
                    <span className="w-11 shrink-0 pr-2.5 text-right text-fg-3/60 select-none tabular-nums">{i + 1}</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                      <LineBody raw={raw} plain={plain[i]} hits={h} len={q.length} current={now_?.line === i ? now_.at : null} />
                    </span>
                  </div>
                </Fragment>
              )
            })}
          </div>
        ))}
      </div>
      {!following && log && !log.done && (
        <button
          onClick={() => {
            stick.current = true
            setFollowing(true)
            const el = box.current
            if (el) el.scrollTop = el.scrollHeight
          }}
          className="absolute right-4 bottom-4 flex h-7 items-center gap-1 rounded-full border border-line-strong bg-surface px-2.5 text-[11.5px] text-fg-2 shadow-[var(--shadow-hover)]"
        >
          <ArrowDown size={12} /> Follow
        </button>
      )}
    </div>
  )
}
