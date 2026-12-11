// What a session has going on besides its own turn: commands left running in the background, subagents, and the
// helper sessions it started through the LARP MCP server. Running ones as cards with a live clock, finished ones
// folded away below.
import {
  Ban,
  Bot,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  SquareTerminal,
  Trash2,
  Users,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Session } from '../../../../../shared/protocol'
import { agentSteps, type BgItem, bgItems, clock, elapsed, groupBg, type Step, stepsLine } from '../../../../../shared/bg-panel.mts'
import { groupOf, labelOf } from '@/lib/session'
import { useTranscript } from '@/lib/transcripts'
import { usePref } from '@/lib/prefs'
import { Hint } from '@/components/ui/tooltip'
import { MiniLoader } from '../Activity'
import { Reveal } from '../Reveal'
import { StatusIcon } from '../StatusIcon'
import { ReaderButton } from './Reader'
import type { SideState } from '@/lib/sidepanel'
import type { SideCtx } from './SidePanel'

// Finished items cleared from view, per session. Only this view forgets them; the transcript keeps them.
const CLEARED = (sid: string): string => `bg-cleared:${sid}`
const clearSubs = new Set<() => void>()
const clearedCache = new Map<string, Set<string>>()
function cleared(sid: string): Set<string> {
  let c = clearedCache.get(sid)
  if (!c) {
    try {
      c = new Set(JSON.parse(localStorage.getItem(CLEARED(sid)) ?? '[]') as string[])
    } catch {
      c = new Set()
    }
    clearedCache.set(sid, c)
  }
  return c
}
function clearFinished(sid: string, ids: string[]): void {
  const next = new Set([...cleared(sid), ...ids])
  clearedCache.set(sid, next)
  localStorage.setItem(CLEARED(sid), JSON.stringify([...next]))
  for (const f of clearSubs) f()
}
function useCleared(sid: string): Set<string> {
  return useSyncExternalStore(
    (f) => {
      clearSubs.add(f)
      return () => clearSubs.delete(f)
    },
    () => cleared(sid)
  )
}

/** The session's background items, recomputed when its transcript changes. */
function useBg(sid: string): BgItem[] {
  const items = useTranscript(sid)
  return useMemo(() => bgItems(items), [items])
}

/** A clock that ticks while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

/** The tab's count: what runs right now. */
export function TasksBadge({ s }: { s: Session }) {
  const n = useBg(s.id).filter((b) => b.status === 'running').length
  if (!n) return null
  return (
    <span data-tasks-badge data-zen-hide className="ml-auto shrink-0 rounded-full bg-[var(--warn)]/15 px-1.5 text-[10.5px] leading-[16px] font-semibold text-[var(--warn-text)] tabular-nums">
      {n}
    </span>
  )
}

function Mark({ b }: { b: BgItem }) {
  if (b.status === 'ok') return <Check size={12} className="text-[var(--ok)]" aria-label="Done" />
  if (b.status === 'failed')
    return (
      <Hint label={b.exit != null ? `Failed, exit code ${b.exit}` : 'Failed'}>
        <X size={12} className="text-[var(--bad)]" aria-label="Failed" />
      </Hint>
    )
  return (
    <Hint label={b.summary || b.endedAt != null ? 'Stopped' : 'Ended without a report, with an earlier run of the session'}>
      <Ban size={11} className="text-fg-3" aria-label="Stopped" />
    </Hint>
  )
}

const KindIcon = ({ b, size = 13 }: { b: BgItem; size?: number }) => (b.kind === 'agent' ? <Bot size={size} /> : <SquareTerminal size={size} />)

function StepRow({ st }: { st: Step }) {
  return (
    <div className="flex items-start gap-2 py-[3px]">
      <span className="mt-[2px] grid size-3.5 shrink-0 place-items-center">
        {st.status === 'running' ? (
          <MiniLoader size={12} color="var(--warn)" />
        ) : st.status === 'failed' ? (
          <X size={10} className="text-[var(--bad)]" />
        ) : (
          <Check size={10} className="text-fg-3" />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg-2">
        {st.text}
        {st.sub && <span className="ml-1.5 font-mono text-[11px] text-fg-3">{st.sub}</span>}
      </span>
    </div>
  )
}

/** A subagent's own calls and task list, from its transcript. */
function useAgentSteps(sid: string, agentId: string | undefined) {
  const items = useTranscript(`${sid}/agent/${agentId ?? ''}`)
  return useMemo(() => agentSteps(items), [items])
}

function AgentDetail({ steps, todos }: ReturnType<typeof agentSteps>) {
  return (
    <div data-bg-steps className="max-h-72 overflow-y-auto">
      {todos && todos.length > 0 && (
        <div className="mb-1.5 border-b border-line pb-1.5">
          {todos.map((t, i) => (
            <div key={i} className="flex items-start gap-2 py-[2px] text-[11.5px]">
              <span className="mt-[2px] grid size-3.5 shrink-0 place-items-center">
                {t.status === 'completed' ? (
                  <Check size={10} className="text-[var(--ok)]" />
                ) : t.status === 'in_progress' ? (
                  <MiniLoader size={12} color="var(--warn)" />
                ) : (
                  <span className="size-2 rounded-full border border-fg-3" />
                )}
              </span>
              <span className={t.status === 'completed' ? 'text-fg-3 line-through' : 'text-fg-2'}>{t.content}</span>
            </div>
          ))}
        </div>
      )}
      {steps.length ? steps.map((st) => <StepRow key={st.id} st={st} />) : <div className="py-1 text-[11.5px] text-fg-3">No tool calls yet.</div>}
    </div>
  )
}

/** What an opened item shows besides an agent's calls: the command, and what Claude Code said at its end. */
function ItemDetail({ b }: { b: BgItem }) {
  const end = b.result ?? b.summary
  return (
    <>
      {b.kind === 'command' && b.detail && (
        <pre className="max-h-40 overflow-y-auto rounded-md bg-surface-2 px-2 py-1.5 font-mono text-[11px] leading-[1.45] break-all whitespace-pre-wrap text-fg-2">
          {b.detail}
        </pre>
      )}
      {end && <pre className="mt-1.5 max-h-48 overflow-y-auto font-sans text-[11.5px] leading-[1.45] whitespace-pre-wrap text-fg-3">{end}</pre>}
    </>
  )
}

function OpenAgent({ sid, b }: { sid: string; b: BgItem }) {
  const s = useAgentSteps(sid, b.agentId)
  return (
    <>
      <AgentDetail {...s} />
      {b.status !== 'running' && (b.result || b.summary) && (
        <div className="mt-1.5 border-t border-line pt-1.5">
          <ItemDetail b={b} />
        </div>
      )}
    </>
  )
}

function RunningCard({
  s,
  b,
  now,
  open,
  onToggle,
  hit
}: {
  s: Session
  b: BgItem
  now: number
  open: boolean
  onToggle: () => void
  /** The task a show_in_panel card opened. */
  hit?: boolean
}) {
  const ms = elapsed(b, now)
  return (
    <div
      data-bg-card={b.id}
      data-task-hit={hit || undefined}
      data-zen-card
      className={['overflow-hidden rounded-lg border border-[var(--warn)]/35 bg-surface', hit ? 'ring-1 ring-[var(--warn)]/50' : ''].join(' ')}
    >
      <div className="flex items-center gap-1.5 py-1 pr-2.5 pl-1.5">
        <button onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 pl-0.5 text-left">
          <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
          <span className="shrink-0 text-[var(--warn-text)]">
            <KindIcon b={b} />
          </span>
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-fg">{b.title}</span>
        </button>
        <span data-bg-clock data-zen-hide className="shrink-0 text-[11px] text-fg-3 tabular-nums">
          {ms != null ? clock(ms) : ''}
        </span>
      </div>
      {b.kind === 'agent' ? <AgentBody sid={s.id} b={b} open={open} onToggle={onToggle} /> : <CommandBody b={b} open={open} />}
    </div>
  )
}

function AgentBody({ sid, b, open, onToggle }: { sid: string; b: BgItem; open: boolean; onToggle: () => void }) {
  const s = useAgentSteps(sid, b.agentId)
  return (
    <div className="px-2 pb-1.5 pl-[26px]">
      <button onClick={onToggle} className="flex w-full min-w-0 items-center gap-1 text-left text-[11.5px] text-fg-3 hover:text-fg-2">
        <span className="truncate">{stepsLine(s.steps, s.todos)}</span>
      </button>
      <Reveal show={open}>
        <div className="mt-1">
          <AgentDetail {...s} />
        </div>
      </Reveal>
    </div>
  )
}

function CommandBody({ b, open }: { b: BgItem; open: boolean }) {
  return (
    <div className="px-2 pb-1.5 pl-[26px]">
      {open ? (
        <ItemDetail b={b} />
      ) : (
        b.detail &&
        b.detail !== b.title && <div className="truncate font-mono text-[11px] text-fg-3">{b.detail.split('\n')[0]}</div>
      )}
    </div>
  )
}

function FinishedRow({ sid, b, open, onToggle, hit }: { sid: string; b: BgItem; open: boolean; onToggle: () => void; hit?: boolean }) {
  const ms = elapsed(b, 0)
  return (
    <div data-bg-row={b.id} data-task-hit={hit || undefined} className={hit ? 'rounded-md bg-surface-2/60' : undefined}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-2">
        <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
        <span className="shrink-0 text-fg-3">
          <KindIcon b={b} size={12} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-2">{b.title}</span>
        <span data-zen-hide className="shrink-0 text-[11px] text-fg-3 tabular-nums">{ms != null ? clock(ms) : ''}</span>
        <span className="grid w-4 shrink-0 place-items-center">
          <Mark b={b} />
        </span>
      </button>
      <Reveal show={open}>
        <div className="pt-0.5 pr-1.5 pb-2 pl-[26px]">{b.kind === 'agent' ? <OpenAgent sid={sid} b={b} /> : <ItemDetail b={b} />}</div>
      </Reveal>
    </div>
  )
}

function SectionHead({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[11.5px] font-medium text-fg-3">{children}</h3>
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)

export function TasksTab({ s, state, ctx }: { s: Session; state?: SideState; ctx: SideCtx }) {
  const all = useBg(s.id)
  const hidden = useCleared(s.id)
  const { running, finished, failed } = useMemo(() => groupBg(all, hidden), [all, hidden])
  const helpers = Object.values(ctx.sessions).filter((x) => x.parent === s.id && !x.archived)
  // Zen hides the run times, so nothing needs the clock to tick.
  const zen = usePref('zen')
  const now = useNow(running.length > 0 && !zen)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [showFinished, setShowFinished] = useState(false)
  const toggle = (id: string): void =>
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const allOpen = running.every((b) => open.has(b.id)) && (showFinished || !finished.length)
  const expandAll = (): void => {
    if (allOpen) {
      setOpen(new Set())
      setShowFinished(false)
    } else {
      setOpen(new Set(running.map((b) => b.id)))
      setShowFinished(true)
    }
  }
  const empty = !running.length && !finished.length && !helpers.length
  // A show_in_panel card's task: opened, scrolled to and marked; a note when the session has none by that id.
  const want = state?.task ?? null
  const isWanted = (b: BgItem): boolean => !!want && (b.id === want.id || b.task === want.id || b.agentId === want.id)
  const hit = want ? (all.find(isWanted)?.id ?? helpers.find((h) => h.id === want.id)?.id ?? null) : null
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!want || !hit) return
    setOpen((o) => new Set([...o, hit]))
    if (finished.some((b) => b.id === hit)) setShowFinished(true)
    requestAnimationFrame(() => {
      box.current?.querySelector('[data-task-hit]')?.scrollIntoView({ block: 'nearest' })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want?.at, hit])

  return (
    <div ref={box} data-side-tasks className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-0.5 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-fg">Background tasks</span>
        {finished.length > 0 && (
          <ReaderButton label="Clear finished" onClick={() => clearFinished(s.id, finished.map((b) => b.id))}>
            <Trash2 size={12} />
          </ReaderButton>
        )}
        {(running.length > 0 || finished.length > 0) && (
          <ReaderButton label={allOpen ? 'Collapse all' : 'Expand all'} onClick={expandAll}>
            {allOpen ? <ChevronsDownUp size={12} /> : <ChevronsUpDown size={12} />}
          </ReaderButton>
        )}
      </div>
      {want && !hit && (
        <div data-task-gone className="mx-2 mb-2 rounded-md bg-surface-2/60 px-2 py-1.5 text-[12px] text-fg-3">
          Task <span className="font-mono">{want.id}</span> is not in this session any more.
        </div>
      )}
      {empty ? (
        <div data-bg-empty className="grid flex-1 place-items-center p-6 text-center text-[12.5px] text-fg-3">
          No background tasks
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {running.length > 0 && (
            <section data-bg-running className="mb-3">
              <SectionHead>
                Running <span data-zen-hide className="tabular-nums">{running.length}</span>
              </SectionHead>
              <div className="flex flex-col gap-1.5">
                {running.map((b) => (
                  <RunningCard
                    hit={b.id === hit}
                    key={b.id}
                    s={s}
                    b={b}
                    now={now}
                    open={open.has(b.id)}
                    onToggle={() => toggle(b.id)}
                  />
                ))}
              </div>
            </section>
          )}
          {finished.length > 0 && (
            <section data-bg-finished className="mb-3">
              <button
                onClick={() => setShowFinished((v) => !v)}
                aria-expanded={showFinished}
                className="mb-0.5 flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-left text-[11.5px] font-medium text-fg-3 transition-colors hover:text-fg-2"
              >
                <ChevronRight size={12} className={['shrink-0 transition-transform', showFinished ? 'rotate-90' : ''].join(' ')} />
                <span>
                  Finished <span data-zen-hide className="tabular-nums">{finished.length}</span>
                  {failed > 0 && (
                    <span className="text-[var(--bad-text)]">
                      {' · '}
                      <span className="tabular-nums">{failed}</span> failed
                    </span>
                  )}
                </span>
              </button>
              <Reveal show={showFinished}>
                {finished.map((b) => <FinishedRow key={b.id} sid={s.id} b={b} open={open.has(b.id)} onToggle={() => toggle(b.id)} hit={b.id === hit} />)}
              </Reveal>
            </section>
          )}
          {helpers.length > 0 && (
            <section className="mb-3">
              <SectionHead>Helper sessions</SectionHead>
              {helpers.map((h) => (
                <button
                  key={h.id}
                  onClick={() => ctx.show(h.id)}
                  data-task-hit={h.id === hit || undefined}
                  className={['flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2', h.id === hit ? 'bg-surface-2' : ''].join(' ')}
                >
                  <Users size={12} className="shrink-0 text-fg-3" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] text-fg">{h.name}</span>
                    <span className="block truncate text-[11.5px] text-fg-3">{cap(labelOf(h))}</span>
                  </span>
                  <StatusIcon group={groupOf(h)} size={11} />
                </button>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  )
}
