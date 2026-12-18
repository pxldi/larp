import { ChevronLeft, ChevronRight, FileSymlink, RotateCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type Changes as ChangesData, type DiffFile, type DiffRange, type DiffStatus, type Rev, type Revisions, rootParent } from '../../../../../shared/files.mts'
import type { Session } from '../../../../../shared/protocol'
import { openFile, setSide, type SideState, useSessionRefresh } from '@/lib/sidepanel'
import { RangePicker } from './RangePicker'
import { RepoSwitch } from './RepoSwitch'
import { ReaderButton } from './Reader'

/** Diff lines drawn per file before "Show all". */
const LINES_MAX = 1200

export const STATUS: Record<DiffStatus, { letter: string; cls: string; label: string }> = {
  added: { letter: 'A', cls: 'text-[var(--ok-text)]', label: 'Added' },
  deleted: { letter: 'D', cls: 'text-[var(--bad-text)]', label: 'Deleted' },
  modified: { letter: 'M', cls: 'text-[var(--amber)]', label: 'Modified' },
  renamed: { letter: 'R', cls: 'text-[var(--blue)]', label: 'Renamed' }
}

type Ends = { from: string; to: string | null }
type Shown = ChangesData & { key: string }

/**
 * What the session changed in its folder: a file list, each with its diff. Refreshes while the session works.
 * The head picks a commit range instead of the working copy and steps through its commits.
 */
export function Changes({ s, state }: { s: Session; state: SideState }) {
  const { range } = state
  // The repository shown: one picked in the head, else the session's own folder (null to main).
  const own = s.worktree?.path ?? s.dir
  const root = state.root && state.root !== own ? state.root : null
  const here = root ?? own
  const [revs, setRevs] = useState<Revisions | null>(null)
  const [rangeCommits, setRangeCommits] = useState<Rev[] | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    setRevs(null)
  }, [root])
  useEffect(() => {
    let live = true
    window.files.revisions(s.id, root).then((r) => live && setRevs(r), () => {})
    return () => void (live = false)
  }, [s.id, s.status, n, root])
  useEffect(() => {
    setRangeCommits(null)
    if (!range) return
    let live = true
    window.files.commits(s.id, range.from, range.to, root).then(
      (c) => live && setRangeCommits(c),
      () => live && setRangeCommits([])
    )
    return () => void (live = false)
  }, [s.id, range?.from, range?.to, range?.to === null ? s.status : '', n, root])

  const commits = range ? (rangeCommits ?? []) : []
  const ready = !range || rangeCommits !== null
  const steps = commits.length + (range?.to === null ? 1 : 0)
  const stepping = !!range
  const step = stepping && ready && state.step != null && state.step < steps ? state.step : null
  // The two ends of the diff shown; null is the view Changes always had.
  const ends: Ends | null = useMemo(() => {
    if (step == null) return range ? { from: range.from, to: range.to } : null
    if (step < commits.length) return { from: commits[step].parents[0] ?? rootParent(revs?.vcs ?? 'git'), to: commits[step].node }
    return { from: commits[commits.length - 1]?.node ?? range!.from, to: null }
  }, [step, range, commits, revs?.vcs])
  const key = `${root ?? ''}|${ends ? `${ends.from}..${ends.to ?? 'wc'}` : 'worktree'}`

  const [data, setData] = useState<Shown | null>(null)
  const last = useRef<Shown | null>(null)
  last.current = data
  const force = useRef(false)
  const { busy, again } = useSessionRefresh(
    s,
    async (live) => {
      if (!ready) return
      // Two commits never change: loaded once, again only on Refresh.
      if (ends?.to && last.current?.key === key && !force.current) return
      force.current = false
      const d = await (ends ? window.files.diff(s.id, ends.from, ends.to, root) : window.files.changes(s.id, root)).catch(
        (e: Error): ChangesData => ({ root: null, base: null, branch: null, files: [], more: 0, error: e.message })
      )
      if (live()) setData({ ...d, key })
    },
    [key, ready]
  )
  const refresh = (): void => {
    force.current = true
    setN((x) => x + 1)
    again()
  }
  const shown = data?.key === key ? data : null
  const files = shown?.files ?? []

  const setStep = (i: number | null): void => setSide(s.id, () => ({ step: i }))
  const move = (d: -1 | 1): void => {
    if (steps < 2) return
    if (step == null) return setStep(d === 1 ? 0 : steps - 1)
    const i = step + d
    setStep(i < 0 || i >= steps ? null : i)
  }

  const totals = useMemo(() => files.reduce((a, f) => ({ add: a.add + f.added, del: a.del + f.removed }), { add: 0, del: 0 }), [files])
  const stepLabel =
    step == null ? (
      <span className="text-fg-2">
        All {commits.length === 1 ? '1 commit' : `${commits.length} commits`}
        {range?.to === null ? ' and uncommitted changes' : ''}
      </span>
    ) : step < commits.length ? (
      <>
        <span className="shrink-0 text-fg-3">
          {step + 1}/{steps}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-brand">{commits[step].short.slice(0, 7)}</span>
        <span className="min-w-0 truncate text-fg-2">{commits[step].subject}</span>
      </>
    ) : (
      <>
        <span className="shrink-0 text-fg-3">
          {step + 1}/{steps}
        </span>
        <span className="truncate text-fg-2">Uncommitted changes</span>
      </>
    )

  return (
    <div
      data-changes
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col outline-none"
      onKeyDown={(e) => {
        const t = e.target as HTMLElement
        if (t.closest('input, textarea, [contenteditable]') || e.ctrlKey || e.altKey || e.metaKey) return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          move(e.key === 'ArrowLeft' ? -1 : 1)
        }
      }}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-[12px]">
        <span className="shrink-0 font-medium text-fg">
          {files.length} {files.length === 1 ? 'file' : 'files'}
        </span>
        {files.length > 0 && (
          <span className="shrink-0 font-mono text-[11px]">
            <span className="text-[var(--ok-text)]">+{totals.add}</span> <span className="text-[var(--bad-text)]">−{totals.del}</span>
          </span>
        )}
        <span className="flex-1" />
        <RepoSwitch session={s.id} own={own} here={here} />
        <RangePicker
          session={s.id}
          root={root}
          revs={revs}
          range={range}
          commits={commits}
          base={!range && shown?.base ? { branch: shown.branch, ref: shown.base.ref, commit: shown.base.commit } : null}
          onPick={(r: { range: DiffRange; commits: Rev[] } | null) => setSide(s.id, () => ({ range: r?.range ?? null, step: null }))}
        />
        <ReaderButton label="Refresh" onClick={refresh}>
          <RotateCw size={12} className={busy ? 'motion-app motion-safe:animate-spin' : ''} />
        </ReaderButton>
      </div>
      {stepping && steps >= 2 && (
        <div data-stepper className="flex h-8 shrink-0 items-center gap-1 border-b border-line px-2 text-[12px]">
          <ReaderButton label="Earlier commit  ←" onClick={() => move(-1)}>
            <ChevronLeft size={13} />
          </ReaderButton>
          <ReaderButton label="Later commit  →" onClick={() => move(1)}>
            <ChevronRight size={13} />
          </ReaderButton>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 px-1">{stepLabel}</span>
          {step != null && (
            <button onClick={() => setStep(null)} className="h-6 shrink-0 rounded-md px-1.5 text-[11px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg">
              Show all
            </button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {shown?.error ? (
          <Empty text={shown.error} />
        ) : shown && !files.length ? (
          <Empty text={ends ? 'No changes in this range.' : 'No changes against the base branch yet.'} />
        ) : (
          files.map((f) => (
            <FileDiff
              key={`${f.oldPath ?? ''}>${f.path}`}
              s={s}
              f={f}
              root={shown?.root ?? null}
              open={files.length <= 20}
              focusAt={state.diff?.path === f.path ? state.diff.at : undefined}
            />
          ))
        )}
        {shown && shown.more > 0 && <div className="px-3 py-2 text-[11.5px] text-fg-3">{shown.more} more untracked files not shown.</div>}
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">{text}</div>
}

function FileDiff({
  s,
  f,
  root,
  open: initial,
  focusAt
}: {
  s: Session
  f: DiffFile
  root: string | null
  open: boolean
  focusAt?: number
}) {
  const [open, setOpen] = useState(initial)
  const [all, setAll] = useState(false)
  const head = useRef<HTMLDivElement>(null)
  // Opened from the explorer: open this file's diff and scroll it to the top. Only fresh requests, so a diff
  // the user closed stays closed when the list refreshes.
  useEffect(() => {
    if (!focusAt || Date.now() - focusAt > 10_000) return
    setOpen(true)
    requestAnimationFrame(() => head.current?.scrollIntoView({ block: 'start' }))
  }, [focusAt])
  const st = STATUS[f.status]
  const slash = f.path.lastIndexOf('/')
  const lines = useMemo(() => f.hunks.flatMap((h) => [{ kind: 'hunk' as const, text: h.header, old: null, new: null }, ...h.lines]), [f])
  const shown = all ? lines : lines.slice(0, LINES_MAX)
  const firstChange = f.hunks.flatMap((h) => h.lines).find((l) => l.kind === 'add')?.new ?? f.hunks[0]?.lines[0]?.new ?? null
  const abs = root ? `${root}/${f.path}` : f.path

  return (
    <div className="border-b border-line">
      <div
        ref={head}
        role="button"
        data-diff-file={f.path}
        onClick={() => setOpen((o) => !o)}
        className="group sticky top-0 z-[1] flex h-8 cursor-default items-center gap-2 bg-surface px-2 text-[12px] hover:bg-surface-hover"
      >
        <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
        <span className={['w-3 shrink-0 text-center font-mono text-[11px] font-semibold', st.cls].join(' ')}>{st.letter}</span>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono">
          <span className="truncate text-fg">{f.path.slice(slash + 1)}</span>
          <span className="min-w-0 truncate text-[11px] text-fg-3" dir="rtl">
            {f.oldPath && f.status === 'renamed' ? `${f.oldPath} →` : f.path.slice(0, Math.max(0, slash))}
          </span>
        </span>
        <span className="shrink-0 font-mono text-[11px]">
          {f.added > 0 && <span className="text-[var(--ok-text)]">+{f.added}</span>} {f.removed > 0 && <span className="text-[var(--bad-text)]">−{f.removed}</span>}
        </span>
        {f.status !== 'deleted' && (
          <span className="opacity-0 group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
            <ReaderButton label="Open file" hint onClick={() => openFile(s.id, abs, firstChange)}>
              <FileSymlink size={12} />
            </ReaderButton>
          </span>
        )}
      </div>
      {open &&
        (f.binary ? (
          <div className="px-8 pb-2 text-[11.5px] text-fg-3">Binary file</div>
        ) : !lines.length ? (
          <div className="px-8 pb-2 text-[11.5px] text-fg-3">{f.status === 'renamed' ? 'Renamed, same content' : 'Empty file'}</div>
        ) : (
          <div className="side-diff">
            {shown.map((l, k) =>
              l.kind === 'hunk' ? (
                <div key={k} className="sd sd-hunk">
                  <span className="sd-n" />
                  <span className="sd-n" />
                  <span className="sd-t">{l.text}</span>
                </div>
              ) : (
                <div key={k} className={`sd sd-${l.kind}`}>
                  <span className="sd-n">{l.old ?? ''}</span>
                  <span className="sd-n">{l.new ?? ''}</span>
                  <span className="sd-t">
                    <span className="sd-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                    {l.text}
                  </span>
                </div>
              )
            )}
            {!all && lines.length > LINES_MAX && (
              <button onClick={() => setAll(true)} className="w-full py-1.5 text-[11.5px] text-fg-3 hover:text-fg">
                Show all {lines.length} lines
              </button>
            )}
          </div>
        ))}
    </div>
  )
}
