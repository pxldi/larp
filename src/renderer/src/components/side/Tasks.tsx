// What a session has going on besides its own turn: commands left running in the background, subagents, and the
// helper sessions it started through the wusel MCP server. Running ones as cards with a live clock, finished ones
// folded away below.
import {
  Ban,
  Bot,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Square,
  SquareTerminal,
  Trash2,
  Users,
  X
} from 'lucide-react'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Session } from '../../../../../shared/protocol'
import { agentOf } from '../../../../../shared/agent-kind.mts'
import { agentSteps, type BgItem, bgItems, clock, elapsed, groupBg, type Step, stepsLine, stopMessage } from '../../../../../shared/bg-panel.mts'
import { readScreen } from '../../../../../shared/screen.mts'
import { groupOf, LABEL } from '@/lib/session'
import { onDraw, screen, submit } from '@/lib/terms'
import { useTranscript } from '@/lib/transcripts'
import { Hint } from '@/components/ui/tooltip'
import { MiniLoader } from '../Activity'
import { StatusIcon } from '../StatusIcon'
import { ReaderButton } from './Reader'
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

// Stops asked for, by session and call: the button waits for the transcript instead of asking twice.
const asked = new Map<string, number>()
const STOP_WAIT = 60_000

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

/** Whether Claude Code shows a prompt that waits for an answer. Typed text would land in it. */
function usePromptUp(sid: string, on: boolean): boolean {
  const [up, setUp] = useState(true)
  useEffect(() => {
    if (!on) return
    // No terminal here means no screen to check, so it counts as up.
    const read = (): void => {
      const lines = screen(sid)
      setUp(!lines.length || !!readScreen(lines).prompt)
    }
    read()
    return onDraw(sid, read)
  }, [sid, on])
  return up
}

/** The tab's count: what runs right now. */
export function TasksBadge({ s }: { s: Session }) {
  const n = useBg(s.id).filter((b) => b.status === 'running').length
  if (!n) return null
  return (
    <span data-tasks-badge className="ml-auto shrink-0 rounded-full bg-[var(--warn)]/15 px-1.5 text-[10.5px] leading-[16px] font-semibold text-[var(--warn-text)] tabular-nums">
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
    <Hint label={b.summary ? 'Stopped' : 'Ended without a report, with an earlier run of the session'}>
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

function StopButton({ s, b, promptUp }: { s: Session; b: BgItem; promptUp: boolean }) {
  const key = `${s.id}:${b.id}`
  const [, redraw] = useState(0)
  const at = asked.get(key)
  const pending = at != null && Date.now() - at < STOP_WAIT
  useEffect(() => {
    if (!pending) return
    const t = setTimeout(() => redraw((n) => n + 1), STOP_WAIT - (Date.now() - (at ?? 0)))
    return () => clearTimeout(t)
  }, [pending, at])
  const label = pending ? 'Asked Claude to stop it' : promptUp ? 'Answer the prompt in the session first' : 'Ask Claude to stop it'
  return (
    // The tooltip sits on a wrapper: a disabled button gets no pointer events, and the hint says why it is off.
    <Hint label={label}>
      <span data-bg-stop-wrap className="grid shrink-0">
        <button
          data-bg-stop
          aria-label={label}
          disabled={pending || promptUp}
          onClick={(e) => {
            e.stopPropagation()
            // Checked again on the click: the screen may have changed since the last draw.
            const lines = screen(s.id)
            if (!lines.length || readScreen(lines).prompt) return
            asked.set(key, Date.now())
            redraw((n) => n + 1)
            void submit(s.id, stopMessage(b), [])
          }}
          className="grid size-6 place-items-center rounded-md text-fg-3 transition-colors hover:bg-surface-2 hover:text-[var(--bad)] disabled:pointer-events-none disabled:opacity-50"
        >
          {pending ? <MiniLoader size={10} color="var(--muted)" /> : <Square size={10} fill="currentColor" />}
        </button>
      </span>
    </Hint>
  )
}

function RunningCard({
  s,
  b,
  now,
  open,
  onToggle,
  canStop,
  promptUp
}: {
  s: Session
  b: BgItem
  now: number
  open: boolean
  onToggle: () => void
  canStop: boolean
  promptUp: boolean
}) {
  const ms = elapsed(b, now)
  return (
    <div data-bg-card={b.id} className="overflow-hidden rounded-lg border border-[var(--warn)]/35 bg-surface">
      <div className="flex items-center gap-1.5 py-1 pr-1 pl-1.5">
        <button onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 pl-0.5 text-left">
          <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
          <span className="shrink-0 text-[var(--warn-text)]">
            <KindIcon b={b} />
          </span>
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-fg">{b.title}</span>
        </button>
        <span data-bg-clock className="shrink-0 text-[11px] text-fg-3 tabular-nums">
          {ms != null ? clock(ms) : ''}
        </span>
        {canStop && b.task && b.background ? <StopButton s={s} b={b} promptUp={promptUp} /> : <span className="w-1" />}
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
      {open && (
        <div className="mt-1">
          <AgentDetail {...s} />
        </div>
      )}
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

function FinishedRow({ sid, b, open, onToggle }: { sid: string; b: BgItem; open: boolean; onToggle: () => void }) {
  const ms = elapsed(b, 0)
  return (
    <div data-bg-row={b.id}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-2">
        <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
        <span className="shrink-0 text-fg-3">
          <KindIcon b={b} size={12} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-2">{b.title}</span>
        <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{ms != null ? clock(ms) : ''}</span>
        <span className="grid w-4 shrink-0 place-items-center">
          <Mark b={b} />
        </span>
      </button>
      {open && <div className="pt-0.5 pr-1.5 pb-2 pl-[26px]">{b.kind === 'agent' ? <OpenAgent sid={sid} b={b} /> : <ItemDetail b={b} />}</div>}
    </div>
  )
}

function SectionHead({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[11.5px] font-medium text-fg-3">{children}</h3>
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)

export function TasksTab({ s, ctx }: { s: Session; ctx: SideCtx }) {
  const all = useBg(s.id)
  const hidden = useCleared(s.id)
  const { running, finished, failed } = useMemo(() => groupBg(all, hidden), [all, hidden])
  const helpers = Object.values(ctx.sessions).filter((x) => x.parent === s.id && !x.archived)
  const now = useNow(running.length > 0)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [showFinished, setShowFinished] = useState(false)
  const canStop = s.running && agentOf(s) === 'claude'
  const promptUp = usePromptUp(s.id, canStop && running.some((b) => b.task && b.background))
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

  return (
    <div data-side-tasks className="flex h-full min-h-0 flex-col">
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
      {empty ? (
        <div data-bg-empty className="grid flex-1 place-items-center p-6 text-center text-[12.5px] text-fg-3">
          No background tasks
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {running.length > 0 && (
            <section data-bg-running className="mb-3">
              <SectionHead>
                Running <span className="tabular-nums">{running.length}</span>
              </SectionHead>
              <div className="flex flex-col gap-1.5">
                {running.map((b) => (
                  <RunningCard
                    key={b.id}
                    s={s}
                    b={b}
                    now={now}
                    open={open.has(b.id)}
                    onToggle={() => toggle(b.id)}
                    canStop={canStop}
                    promptUp={promptUp}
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
                  Finished <span className="tabular-nums">{finished.length}</span>
                  {failed > 0 && (
                    <span className="text-[var(--bad-text)]">
                      {' · '}
                      <span className="tabular-nums">{failed}</span> failed
                    </span>
                  )}
                </span>
              </button>
              {showFinished && finished.map((b) => <FinishedRow key={b.id} sid={s.id} b={b} open={open.has(b.id)} onToggle={() => toggle(b.id)} />)}
            </section>
          )}
          {helpers.length > 0 && (
            <section className="mb-3">
              <SectionHead>Helper sessions</SectionHead>
              {helpers.map((h) => (
                <button
                  key={h.id}
                  onClick={() => ctx.show(h.id)}
                  className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2"
                >
                  <Users size={12} className="shrink-0 text-fg-3" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] text-fg">{h.name}</span>
                    <span className="block truncate text-[11.5px] text-fg-3">{cap(LABEL[groupOf(h)])}</span>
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
