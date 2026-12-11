// The Forge tab of the side panel: the pull or merge request of the session's branch and the branch's
// pipelines on GitHub or GitLab, with their jobs, logs, retry and cancel. It asks main only while it shows.
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleDashed,
  Clock,
  GitBranch,
  GitMerge,
  GitMergeConflict,
  KeyRound,
  LogIn,
  MessageSquareQuote,
  OctagonX,
  RefreshCw,
  RotateCcw,
  Server,
  SquareX,
  TriangleAlert,
  Unplug,
  Workflow,
  X
} from 'lucide-react'
import { Fragment, type ReactNode, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { duration, type ForgeCan, type ForgeChange, type ForgeJob, type ForgePipeline, type ForgeProblem, type ForgeView, isLive } from '../../../../../shared/forge.mts'
import { jobQuote, logLines } from '../../../../../shared/forge-log.mts'
import type { Session } from '../../../../../shared/protocol'
import { Hint } from '@/components/ui/tooltip'
import { openPage } from '@/lib/browser'
import { useForgeView, useJobs, useNow } from '@/lib/forge'
import { addQuote } from '@/lib/quotes'
import { openSettings } from '../../settings/store'
import { PR_LOOK } from '../PrIcon'
import { RUN_LOOK, RunIcon } from '../ForgeDot'
import { JobLog } from './ForgeLog'
import { ReaderButton } from './Reader'
import { Grow, useArrival } from '../Grow'
import { Reveal } from '../Reveal'

const FORGE_NAME = { github: 'GitHub', gitlab: 'GitLab' } as const

/** "3m ago", for when the panel last heard from the forge. */
function ago(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  return `${Math.round(s / 60)}m ago`
}

/** How long a run took, or has run so far (a live clock while it runs). */
export function runTime(r: { startedAt: string | null; finishedAt: string | null; status: string }, now: number): string | null {
  if (!r.startedAt) return null
  const start = Date.parse(r.startedAt)
  const end = r.finishedAt ? Date.parse(r.finishedAt) : r.status === 'running' ? now : null
  return end != null && Number.isFinite(start) ? duration(end - start) : null
}

/** The session's Forge tab. */
export function ForgeTab({ s }: { s: Session }) {
  const { view, at, busy, again, tick } = useForgeView(s)
  const [open, setOpen] = useState<{ job: ForgeJob; pipeline: ForgePipeline } | null>(null)
  const now = useNow(true)
  if (open && view?.where) {
    const p = view.pipelines.find((x) => x.id === open.pipeline.id) ?? open.pipeline
    return <JobLog s={s} view={view} job={open.job} pipeline={p} tick={tick} onBack={() => setOpen(null)} onAct={again} />
  }
  return (
    <div data-forge className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <Workflow size={13} className="shrink-0 text-fg-3" />
        <div className="min-w-0 flex-1 truncate text-[12px]">
          {view?.where ? (
            <>
              <span className="text-fg-3">{FORGE_NAME[view.where.kind]} · </span>
              <span className="font-medium text-fg-2">{view.where.project}</span>
            </>
          ) : (
            <span className="text-fg-3">Forge</span>
          )}
        </div>
        {view?.branch && (
          <span className="flex min-w-0 max-w-[45%] items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-2">
            <GitBranch size={11} className="shrink-0 text-fg-3" />
            <span className="truncate">{view.branch}</span>
          </span>
        )}
        {at && <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{ago(now - at)}</span>}
        <ReaderButton label="Refresh" onClick={again}>
          <RefreshCw size={12} className={busy ? 'motion-app motion-safe:animate-spin' : ''} />
        </ReaderButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {!view ? (
          <Skeleton />
        ) : view.problem ? (
          <Problem problem={view.problem} hint={view.hint} host={view.where?.host ?? null} />
        ) : (
          <div className="space-y-4">
            {view.change ? (
              <ChangeCard s={s} c={view.change} kind={view.where!.kind} branch={view.branch!} />
            ) : (
              <Quiet icon={<GitMerge size={14} />}>
                No {view.where!.kind === 'github' ? 'pull request' : 'merge request'} for this branch yet.
              </Quiet>
            )}
            <section data-forge-pipelines>
              <h3 className="mb-1.5 flex items-center gap-2 text-[11.5px] font-medium text-fg-3">Pipelines</h3>
              {view.pipelines.length ? (
                <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                  {view.pipelines.map((p, i) => (
                    <PipelineRow
                      key={p.id}
                      s={s}
                      p={p}
                      view={view}
                      first={i === 0}
                      tick={tick}
                      now={now}
                      onAct={again}
                      onJob={(job) => setOpen({ job, pipeline: p })}
                    />
                  ))}
                </div>
              ) : (
                <Quiet icon={<CircleDashed size={14} />}>No pipeline for {view.branch} yet.</Quiet>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="space-y-3" aria-busy>
      <div className="skel h-[118px] rounded-xl" />
      <div className="skel h-[44px] rounded-xl" />
      <div className="skel h-[44px] rounded-xl" />
    </div>
  )
}

function Quiet({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div data-forge-quiet className="flex items-center gap-2.5 rounded-xl border border-dashed border-line-strong px-3 py-2.5 text-[12px] text-fg-3">
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

const PROBLEM: Record<ForgeProblem, { title: string; Icon: typeof Unplug }> = {
  'no-repo': { title: 'No git repository', Icon: Unplug },
  'no-remote': { title: 'No remote', Icon: Unplug },
  'no-forge': { title: 'Not on GitHub or GitLab', Icon: Server },
  'no-branch': { title: 'Not on a branch', Icon: GitBranch },
  'no-gh': { title: 'GitHub CLI missing', Icon: LogIn },
  'logged-out': { title: 'Not logged in', Icon: LogIn },
  'no-token': { title: 'No GitLab token', Icon: KeyRound },
  error: { title: 'The forge did not answer', Icon: TriangleAlert }
}

/** Why there is nothing to show, in one line, with the way out when there is one. */
function Problem({ problem, hint, host }: { problem: ForgeProblem; hint: string | null; host: string | null }) {
  const p = PROBLEM[problem]
  return (
    <div data-forge-problem={problem} className="grid h-full min-h-[200px] place-items-center">
      <div className="flex max-w-[300px] flex-col items-center text-center">
        <span className="mb-3 grid size-9 place-items-center rounded-xl bg-surface-2 text-fg-3">
          <p.Icon size={16} />
        </span>
        <div className="text-[13px] font-medium text-fg">{p.title}</div>
        {hint && <p className="mt-1 text-[12px] leading-relaxed text-fg-3">{hint}</p>}
        {/* A self-hosted GitLab on a host LARP does not know lands on no-forge until it is set up. */}
        {(problem === 'no-token' || problem === 'no-forge') && (
          <button
            onClick={() => openSettings('forge')}
            className="mt-3 h-7 rounded-lg border border-line-strong px-2.5 text-[12px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Open Settings → Forge
          </button>
        )}
        {problem === 'logged-out' && (
          <code className="mt-3 rounded-md bg-surface-2 px-2 py-1 font-mono text-[11.5px] text-fg-2">
            gh auth login{host && host !== 'github.com' ? ` --hostname ${host}` : ''}
          </code>
        )}
      </div>
    </div>
  )
}

const STATE_TEXT = { draft: 'Draft', open: 'Open', merged: 'Merged', closed: 'Closed' } as const

/** The pull or merge request: what it is, whether it merges, its checks and who reviews it. */
function ChangeCard({ s, c, kind, branch }: { s: Session; c: ForgeChange; kind: 'github' | 'gitlab'; branch: string }) {
  const look = PR_LOOK[c.state]
  const mark = kind === 'github' ? '#' : '!'
  return (
    <section data-forge-change={c.state} className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)]">
      <div className="flex items-start gap-2.5">
        <span className="mt-[1px] grid size-6 shrink-0 place-items-center rounded-lg" style={{ color: look.color, background: `color-mix(in srgb, ${look.color} 14%, transparent)` }}>
          <look.Icon size={13} strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[13px] leading-snug font-medium text-fg">
            {c.title} <span className="font-normal text-fg-3 tabular-nums">{mark}{c.number}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-fg-3">
            <span className="rounded-full px-1.5 py-px text-[10.5px] font-semibold" style={{ color: look.color, background: `color-mix(in srgb, ${look.color} 13%, transparent)` }}>
              {STATE_TEXT[c.state]}
            </span>
            <span className="min-w-0 truncate font-mono text-[11px]">
              {c.base} ← {branch}
            </span>
            {c.author && <span>· {c.author}</span>}
          </div>
        </div>
      </div>
      <div className="mt-3 space-y-1.5 pl-[34px] text-[12px]">
        <Merge c={c} />
        <Checks c={c} />
        <Reviewers c={c} />
      </div>
      <div className="mt-3 flex items-center gap-1.5 pl-[34px]">
        <button
          data-forge-open
          onClick={() => openPage(s.id, c.url)}
          className="flex h-7 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[12px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <ArrowUpRight size={12} /> Open in the panel’s browser
        </button>
      </div>
    </section>
  )
}

function Line({ icon, color, children }: { icon: ReactNode; color?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-fg-2">
      <span className="grid size-4 shrink-0 place-items-center" style={{ color }}>
        {icon}
      </span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function Merge({ c }: { c: ForgeChange }) {
  if (!c.mergeable) return null
  if (c.mergeable === 'conflict')
    return (
      <Line icon={<GitMergeConflict size={13} />} color="var(--bad)">
        <span data-forge-merge="conflict">Merge conflict with {c.base}</span>
      </Line>
    )
  if (c.mergeable === 'checking')
    return (
      <Line icon={<CircleDashed size={13} />} color="var(--muted)">
        <span data-forge-merge="checking">Checking whether it merges…</span>
      </Line>
    )
  if (c.mergeable === 'blocked')
    return (
      <Line icon={<OctagonX size={13} />} color="var(--amber)">
        <span data-forge-merge="blocked">No conflicts, but not ready: {c.mergeNote ?? 'something holds it'}</span>
      </Line>
    )
  return (
    <Line icon={<Check size={13} strokeWidth={2.6} />} color="var(--ok)">
      <span data-forge-merge="yes">No conflicts with {c.base}{c.mergeNote ? ` · ${c.mergeNote}` : ''}</span>
    </Line>
  )
}

function Checks({ c }: { c: ForgeChange }) {
  const k = c.checks
  if (!k.total) return <Line icon={<CircleDashed size={13} />} color="var(--muted)">No checks</Line>
  const color = k.failed ? 'var(--bad)' : k.pending ? 'var(--blue)' : 'var(--ok)'
  const parts = [k.failed && `${k.failed} failed`, k.pending && `${k.pending} running`, k.passed && `${k.passed} passed`].filter(Boolean)
  return (
    <Line icon={k.failed ? <X size={13} strokeWidth={2.6} /> : k.pending ? <Clock size={13} /> : <Check size={13} strokeWidth={2.6} />} color={color}>
      <span data-forge-checks>
        {k.total} check{k.total > 1 ? 's' : ''}: {parts.join(', ')}
      </span>
    </Line>
  )
}

const REVIEW = {
  approved: { label: 'approved', color: 'var(--ok)', Icon: Check },
  changes: { label: 'asked for changes', color: 'var(--bad)', Icon: X },
  commented: { label: 'commented', color: 'var(--muted)', Icon: MessageSquareQuote },
  requested: { label: 'review requested', color: 'var(--muted)', Icon: Clock }
} as const

function Reviewers({ c }: { c: ForgeChange }) {
  const { given, required } = c.approvals
  return (
    <div className="flex items-start gap-2 text-fg-2">
      <span className="grid size-4 shrink-0 place-items-center text-fg-3">
        <Check size={13} />
      </span>
      <div className="min-w-0 flex-1">
        <span data-forge-approvals>
          {required ? `${given} of ${required} approvals` : given ? `${given} approval${given > 1 ? 's' : ''}` : c.reviewers.length ? 'No approval yet' : 'No reviewers'}
        </span>
        {c.reviewers.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {c.reviewers.map((r) => {
              const l = REVIEW[r.state]
              return (
                <Hint key={r.name} label={`${r.name} · ${l.label}`}>
                  <span data-forge-reviewer={r.state} className="flex h-5 items-center gap-1 rounded-full border border-line bg-surface-2 pr-2 pl-1 text-[11px] text-fg-2">
                    <l.Icon size={10} strokeWidth={2.6} style={{ color: l.color }} />
                    {r.name}
                  </span>
                </Hint>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/** A button that asks once more before it acts (cancel). */
function Confirm({ label, ask, onYes, children }: { label: string; ask: string; onYes: () => void; children: ReactNode }) {
  const [asking, setAsking] = useState(false)
  if (asking)
    return (
      <span data-forge-confirm className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <span className="text-[11px] text-fg-2">{ask}</span>
        <button
          autoFocus
          onClick={() => {
            setAsking(false)
            onYes()
          }}
          className="h-6 rounded-md bg-[var(--bad)] px-2 text-[11px] font-semibold text-white"
        >
          Yes
        </button>
        <button onClick={() => setAsking(false)} className="h-6 rounded-md px-1.5 text-[11px] text-fg-3 hover:bg-surface-2 hover:text-fg">
          No
        </button>
      </span>
    )
  return (
    <ActButton label={label} onClick={() => setAsking(true)}>
      {children}
    </ActButton>
  )
}

/** `label` is the button's accessible name; `hint` shows it as a tooltip, for an icon that does not say what it does. */
function ActButton({ label, hint, onClick, children }: { label: string; hint?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Hint label={hint ? label : null}>
      <button
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
        className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
      >
        {children}
      </button>
    </Hint>
  )
}

/** Retry or cancel through main; a toast says how it went. */
export async function act(session: string, what: 'retry' | 'cancel', target: 'pipeline' | 'job', id: number, name: string, done: () => void): Promise<void> {
  try {
    await window.forge.act(session, what, target, id)
    toast(`${what === 'retry' ? 'Retrying' : 'Canceling'} ${name}`)
    done()
  } catch (e) {
    toast(`Could not ${what} ${name}`, { description: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
  }
}

/** Put a failed job's log, cut down around its error, in the composer as a quote. Not sent. */
export async function sendJob(s: Session, view: ForgeView, job: ForgeJob, pipeline: ForgePipeline, text?: string): Promise<void> {
  try {
    const raw = text ?? (await window.forge.log(s.id, job.id)).text
    if (!raw.trim()) {
      toast('No log to quote yet')
      return
    }
    const q = jobQuote({ job, pipeline, project: view.where?.project ?? '', branch: view.branch, log: logLines(raw) })
    addQuote(s.id, q.text, { raw: true, label: q.label })
    toast(`${job.name} quoted in the composer`, { description: 'Add a line and send it when you are ready.' })
  } catch (e) {
    toast(`Could not read the log of ${job.name}`, { description: (e as Error).message })
  }
}

function PipelineActions({ s, p, can, onAct }: { s: Session; p: ForgePipeline; can: ForgeCan; onAct: () => void }) {
  const name = `pipeline #${p.number ?? p.id}`
  return (
    <span className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
      {can.retryPipeline && !isLive(p.status) && (
        <ActButton label={p.status === 'failed' ? 'Retry the failed jobs' : 'Run again'} onClick={() => void act(s.id, 'retry', 'pipeline', p.id, name, onAct)}>
          <RotateCcw size={12} />
        </ActButton>
      )}
      {can.cancelPipeline && isLive(p.status) && (
        <Confirm label="Cancel the pipeline" ask="Cancel?" onYes={() => void act(s.id, 'cancel', 'pipeline', p.id, name, onAct)}>
          <SquareX size={12} />
        </Confirm>
      )}
      <ActButton label="Open in the panel’s browser" onClick={() => openPage(s.id, p.url)}>
        <ArrowUpRight size={12} />
      </ActButton>
    </span>
  )
}

/** One pipeline; open, its stages and jobs. The newest opens by itself when it runs or failed. */
function PipelineRow({
  s,
  p,
  view,
  first,
  tick,
  now,
  onAct,
  onJob
}: {
  s: Session
  p: ForgePipeline
  view: ForgeView
  first: boolean
  tick: number
  now: number
  onAct: () => void
  onJob: (j: ForgeJob) => void
}) {
  const [open, setOpen] = useState(first && (isLive(p.status) || p.status === 'failed'))
  const { jobs, error } = useJobs(s.id, open ? p.id : null, tick, p.status)
  const arrival = useArrival(!!jobs?.length)
  const time = runTime(p, now)
  const stages = useMemo(() => {
    const m = new Map<string, ForgeJob[]>()
    for (const j of jobs ?? []) m.set(j.stage, [...(m.get(j.stage) ?? []), j])
    return [...m]
  }, [jobs])
  return (
    <div data-forge-pipeline={p.id} data-status={p.status}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen((o) => !o))}
        className="flex h-11 cursor-default items-center gap-2 px-2.5 transition-colors hover:bg-surface-hover"
      >
        <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
        <RunIcon status={p.status} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5 text-[12.5px]">
            <span className="font-medium text-fg tabular-nums">#{p.number ?? p.id}</span>
            <span className="min-w-0 truncate text-fg-2">{p.title}</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-fg-3">
            <span style={{ color: p.status === 'failed' ? 'var(--bad-text)' : undefined }}>{RUN_LOOK[p.status].label}</span>
            {p.sha && <span className="font-mono">· {p.sha.slice(0, 7)}</span>}
            {time && <span className="tabular-nums">· {time}</span>}
          </div>
        </div>
        <PipelineActions s={s} p={p} can={view.can} onAct={onAct} />
      </div>
      {/* Unfolds, then follows the skeleton turning into the jobs, which fade in. */}
      <Reveal show={open}>
        <Grow>
          <div className="border-t border-line bg-surface-2/50 px-2.5 py-2">
            {error ? (
              <div className="text-[11.5px] text-[var(--bad-text)]">{error}</div>
            ) : !jobs ? (
              <div className="skel h-6 rounded-md" />
            ) : !jobs.length ? (
              <div className="text-[11.5px] text-fg-3">No jobs.</div>
            ) : (
              <div className={arrival}>
                {stages.map(([stage, list]) => (
                  <Fragment key={stage}>
                    {stage && <div className="mt-1.5 mb-0.5 px-1 text-[10.5px] font-semibold tracking-wide text-fg-3 uppercase first:mt-0">{stage}</div>}
                    {list.map((j) => (
                      <JobRow key={j.id} s={s} j={j} p={p} view={view} now={now} onAct={onAct} onOpen={() => onJob(j)} />
                    ))}
                  </Fragment>
                ))}
              </div>
            )}
          </div>
        </Grow>
      </Reveal>
    </div>
  )
}

function JobRow({ s, j, p, view, now, onAct, onOpen }: { s: Session; j: ForgeJob; p: ForgePipeline; view: ForgeView; now: number; onAct: () => void; onOpen: () => void }) {
  const time = runTime(j, now)
  const failed = j.status === 'failed'
  return (
    <div
      data-forge-job={j.id}
      data-status={j.status}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      className="group/job flex h-8 cursor-default items-center gap-2 rounded-lg px-1 transition-colors hover:bg-surface"
    >
      <RunIcon status={j.status} size={14} />
      <span className="min-w-0 flex-1 truncate text-[12px] text-fg-2">
        {j.name}
        {j.allowFailure && failed && <span className="ml-1.5 text-[10.5px] text-fg-3">allowed to fail</span>}
      </span>
      {time && <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{time}</span>}
      <span className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
        {failed && (
          <ActButton label="Send to session: the log around the error, as a quote" hint onClick={() => void sendJob(s, view, j, p)}>
            <MessageSquareQuote size={12} />
          </ActButton>
        )}
        {view.can.retryJob && !isLive(j.status) && j.status !== 'skipped' && (
          <ActButton label="Retry the job" onClick={() => void act(s.id, 'retry', 'job', j.id, j.name, onAct)}>
            <RotateCcw size={12} />
          </ActButton>
        )}
        {view.can.cancelJob && isLive(j.status) && (
          <Confirm label="Cancel the job" ask="Cancel?" onYes={() => void act(s.id, 'cancel', 'job', j.id, j.name, onAct)}>
            <SquareX size={12} />
          </Confirm>
        )}
      </span>
    </div>
  )
}
