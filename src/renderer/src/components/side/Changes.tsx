import { ChevronLeft, ChevronRight, FileSymlink, MessageSquareCode, RotateCw, SquareCheck, Square } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Changes as ChangesData, DiffFile, DiffStatus, Revisions } from '../../../../../shared/files.mts'
import type { Session } from '../../../../../shared/protocol'
import {
  type AnchorLine,
  CONTEXT,
  type CommentKind,
  diffHash,
  placeComment,
  rangeKey,
  type Review,
  type ReviewComment,
  type ReviewRange,
  type Rev,
  rootParent,
  rowsOf,
  where
} from '../../../../../shared/review.mts'
import { Hint } from '@/components/ui/tooltip'
import { makeReview, saveReview, useReviews, withComment } from '@/lib/reviews'
import { openFile, setSide, type SideState, useSessionRefresh } from '@/lib/sidepanel'
import { RangePicker } from './RangePicker'
import { ReaderButton } from './Reader'
import { CommentCard, CommentEditor, CommentList } from './Review'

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
 * The head picks a commit range instead of the working copy, steps through its commits, and switches review
 * mode: comments on lines, viewed ticks, and the comment list that sends them to the session.
 */
export function Changes({ s, state }: { s: Session; state: SideState }) {
  const { range, reviewing } = state
  const [revs, setRevs] = useState<Revisions | null>(null)
  /** The working copy view as a range: its base, and the commits since. */
  const [wt, setWt] = useState<{ range: ReviewRange; commits: Rev[] } | null>(null)
  const [rangeCommits, setRangeCommits] = useState<Rev[] | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    window.files.revisions(s.id).then((r) => live && setRevs(r), () => {})
    window.files.resolve(s.id, { kind: 'worktree' }).then((r) => live && setWt('error' in r ? null : r), () => {})
    return () => void (live = false)
  }, [s.id, s.status, n])
  useEffect(() => {
    setRangeCommits(null)
    if (!range) return
    let live = true
    window.files.commits(s.id, range.from, range.to).then(
      (c) => live && setRangeCommits(c),
      () => live && setRangeCommits([])
    )
    return () => void (live = false)
  }, [s.id, range?.from, range?.to, range?.to === null ? s.status : '', n])

  const cur: ReviewRange | null = range ?? wt?.range ?? null
  const commits = range ? (rangeCommits ?? []) : (wt?.commits ?? [])
  const ready = !range || rangeCommits !== null
  const steps = commits.length + (cur?.to === null ? 1 : 0)
  const stepping = !!range || reviewing
  const step = stepping && ready && state.step != null && state.step < steps ? state.step : null
  // The two ends of the diff shown; null is the view Changes always had.
  const ends: Ends | null = useMemo(() => {
    if (step == null) return range ? { from: range.from, to: range.to } : null
    if (step < commits.length) return { from: commits[step].parents[0] ?? rootParent(revs?.vcs ?? 'git'), to: commits[step].node }
    return { from: commits[commits.length - 1]?.node ?? cur!.from, to: null }
  }, [step, range, commits, cur, revs?.vcs])
  const key = ends ? `${ends.from}..${ends.to ?? 'wc'}` : 'worktree'
  /** What a comment made now is made on. */
  const at: Ends | null = ends ?? (wt ? { from: wt.range.from, to: null } : null)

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
      const d = await (ends ? window.files.diff(s.id, ends.from, ends.to) : window.files.changes(s.id)).catch(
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

  const reviews = useReviews(s.id)
  const review = cur ? (reviews.find((r) => rangeKey(r.range) === rangeKey(cur)) ?? null) : null
  const ensure = (): Review | null =>
    review ?? (cur && revs?.vcs && shown ? makeReview(s.id, { vcs: revs.vcs, root: shown.root ?? '', range: cur, head: cur.to ?? revs.revs[0]?.node ?? cur.from }) : null)
  const openCount = review?.comments.filter((c) => c.status === 'open').length ?? 0

  const setStep = (i: number | null): void => setSide(s.id, () => ({ step: i }))
  const move = (d: -1 | 1): void => {
    if (steps < 2) return
    if (step == null) return setStep(d === 1 ? 0 : steps - 1)
    const i = step + d
    setStep(i < 0 || i >= steps ? null : i)
  }

  // A jump from an R chip: open the comment's file and flash it, or its row in the list when it is not in view.
  const [flash, setFlash] = useState<{ n: number; at: number } | null>(null)
  const done = useRef(0)
  const files = shown?.files ?? []
  const placedAll = useMemo(() => {
    const out = new Map<number, { path: string; first: number; last: number }>()
    if (!review || !at) return out
    for (const c of review.comments)
      for (const f of files) {
        const p = placeComment(c, f, at)
        if (p) {
          out.set(c.n, { path: f.path, ...p })
          break
        }
      }
    return out
  }, [review, files, at?.from, at?.to])
  const jumpTo = (c: ReviewComment): void => {
    const now = Date.now()
    setFlash({ n: c.n, at: now })
    if (!placedAll.has(c.n)) {
      const row = document.querySelector(`[data-side-panel="${s.id}"] [data-comment-row="${c.n}"]`)
      row?.scrollIntoView({ block: 'nearest' })
      row?.animate([{ background: 'var(--accent-soft)' }, { background: 'transparent' }], { duration: 1400 })
    }
  }
  useEffect(() => {
    const j = state.jump
    if (!j || j.at === done.current || Date.now() - j.at > 10_000 || !review || review.id !== j.review || !shown) return
    const c = review.comments.find((x) => x.n === j.n)
    if (!c) return
    done.current = j.at
    requestAnimationFrame(() => jumpTo(c))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.jump?.at, review?.id, shown?.key, placedAll])

  const totals = useMemo(() => files.reduce((a, f) => ({ add: a.add + f.added, del: a.del + f.removed }), { add: 0, del: 0 }), [files])
  const stepLabel =
    step == null ? (
      <span className="text-fg-2">
        All {commits.length === 1 ? '1 commit' : `${commits.length} commits`}
        {cur?.to === null ? ' and uncommitted changes' : ''}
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
        <RangePicker
          session={s.id}
          revs={revs}
          range={range}
          commits={commits}
          base={!range && shown?.base ? { branch: shown.branch, ref: shown.base.ref, commit: shown.base.commit } : null}
          onPick={(r) => setSide(s.id, () => ({ range: r?.range ?? null, step: null }))}
        />
        {revs?.vcs && (
        <Hint label={reviewing ? 'Leave review mode' : 'Review: comment on lines and send the comments to the session'}>
          <button
            data-review-toggle
            aria-pressed={reviewing}
            onClick={() => setSide(s.id, () => ({ reviewing: !reviewing }))}
            className={[
              'flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors hover:bg-surface-2 hover:text-fg',
              reviewing ? 'bg-brand-soft text-brand hover:bg-brand-soft hover:text-brand' : 'text-fg-3'
            ].join(' ')}
          >
            <MessageSquareCode size={12} />
            {reviewing ? 'Review' : openCount > 0 ? openCount : null}
            {reviewing && openCount > 0 && <span className="rounded bg-brand px-1 text-[10px] leading-[15px] text-white">{openCount}</span>}
          </button>
        </Hint>
        )}
        <ReaderButton label="Refresh" onClick={refresh}>
          <RotateCw size={12} className={busy ? 'animate-spin' : ''} />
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
      {reviewing && !review?.comments.length && shown && files.length > 0 && (
        <div className="shrink-0 border-b border-line bg-brand-soft/60 px-3 py-1.5 text-[11.5px] text-fg-2">
          Click a line number to comment on it, or drag over several. Tick files as viewed as you go.
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {shown?.error ? (
          <Empty text={shown.error} />
        ) : shown && !files.length ? (
          <Empty text={ends ? 'No changes in this range.' : 'No changes against the base branch yet.'} />
        ) : (
          files.map((f) => {
            const mine = review && at ? review.comments.filter((c) => placedAll.get(c.n)?.path === f.path) : []
            return (
              <FileDiff
                key={`${f.oldPath ?? ''}>${f.path}`}
                s={s}
                f={f}
                root={shown?.root ?? null}
                open={files.length <= 20}
                focusAt={state.diff?.path === f.path ? state.diff.at : undefined}
                rv={
                  reviewing && at
                    ? {
                        review,
                        at,
                        comments: mine.map((c) => ({ c, ...placedAll.get(c.n)! })),
                        viewed: step == null ? (review?.viewed[f.path] === diffHash(f) ? true : false) : null,
                        flash: flash && mine.some((c) => c.n === flash.n) ? flash : null,
                        onViewed: () => {
                          const r = ensure()
                          if (!r) return
                          const viewed = { ...r.viewed }
                          if (viewed[f.path] === diffHash(f)) delete viewed[f.path]
                          else viewed[f.path] = diffHash(f)
                          saveReview({ ...r, viewed })
                        },
                        onComment: (anchor, body, kind) => {
                          const r = ensure()
                          if (r) saveReview(withComment(r, { ...anchor, body, kind, at }))
                        }
                      }
                    : null
                }
              />
            )
          })
        )}
        {shown && shown.more > 0 && <div className="px-3 py-2 text-[11.5px] text-fg-3">{shown.more} more untracked files not shown.</div>}
      </div>
      {reviewing && review && review.comments.length > 0 && <CommentList review={review} placed={new Set(placedAll.keys())} onJump={jumpTo} />}
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">{text}</div>
}

type Anchor = Pick<ReviewComment, 'path' | 'oldPath' | 'side' | 'start' | 'end' | 'lines' | 'before' | 'after'>

interface ReviewProps {
  review: Review | null
  at: Ends
  /** This file's comments and the rows they cover (indexes into rowsOf). */
  comments: { c: ReviewComment; first: number; last: number }[]
  /** Ticked as viewed; null where ticks do not apply (one step of a range). */
  viewed: boolean | null
  flash: { n: number; at: number } | null
  onViewed: () => void
  onComment: (a: Anchor, body: string, kind: CommentKind) => void
}

/** The comment's anchor for rows `a`..`b` of a file: the side its numbers count in, the rows, the context. */
function anchorOf(f: DiffFile, rows: AnchorLine[], a: number, b: number): Anchor {
  const picked = rows.slice(a, b + 1)
  const side = picked.some((l) => l.kind !== 'del') ? 'new' : 'old'
  const nums = picked.map((l) => (side === 'new' ? l.new : l.old)).filter((x): x is number => x != null)
  const onSide = (l: AnchorLine): boolean => (side === 'new' ? l.kind !== 'del' : l.kind !== 'add')
  return {
    path: f.path,
    oldPath: f.oldPath,
    side,
    start: Math.min(...nums),
    end: Math.max(...nums),
    lines: picked.map((l) => ({ ...l })),
    before: rows.slice(0, a).filter(onSide).slice(-CONTEXT).map((l) => l.text),
    after: rows.slice(b + 1).filter(onSide).slice(0, CONTEXT).map((l) => l.text)
  }
}

function FileDiff({ s, f, root, open: initial, focusAt, rv }: { s: Session; f: DiffFile; root: string | null; open: boolean; focusAt?: number; rv: ReviewProps | null }) {
  const [open, setOpen] = useState(initial && rv?.viewed !== true)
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
  const rows = useMemo(() => rowsOf(f), [f])
  /** The diff as drawn: hunk headers, and each line with its index in `rows` and its hunk. */
  const lines = useMemo(() => {
    const out: ({ kind: 'hunk'; text: string; hunk: number } | (AnchorLine & { i: number; hunk: number }))[] = []
    let i = 0
    f.hunks.forEach((h, hi) => {
      out.push({ kind: 'hunk', text: h.header, hunk: hi })
      for (const l of h.lines) out.push({ ...l, i: i++, hunk: hi })
    })
    return out
  }, [f])
  const shown = all ? lines : lines.slice(0, LINES_MAX)
  const firstChange = f.hunks.flatMap((h) => h.lines).find((l) => l.kind === 'add')?.new ?? f.hunks[0]?.lines[0]?.new ?? null
  const abs = root ? `${root}/${f.path}` : f.path

  // ---- Review: picking lines in the gutter, the editor, the comments under their lines
  const [sel, setSelState] = useState<{ a: number; b: number; hunk: number } | null>(null)
  const selRef = useRef(sel)
  const setSel = (x: typeof sel): void => {
    selRef.current = x
    setSelState(x)
  }
  const [draft, setDraft] = useState<Anchor | null>(null)
  const dragging = useRef(false)
  useEffect(() => {
    if (!sel) return
    const up = (): void => {
      const x = selRef.current
      if (!dragging.current || !x) return
      dragging.current = false
      setDraft(anchorOf(f, rows, Math.min(x.a, x.b), Math.max(x.a, x.b)))
    }
    addEventListener('pointerup', up)
    return () => removeEventListener('pointerup', up)
  }, [sel, f, rows])
  useEffect(() => {
    if (rv?.flash) {
      setOpen(true)
      const c = rv.comments.find((x) => x.c.n === rv.flash!.n)
      if (c && c.last + f.hunks.length >= LINES_MAX) setAll(true)
    }
  }, [rv?.flash?.at])
  const draftPlace = draft ? placeComment({ ...draft, at: rv?.at ?? { from: '', to: null } }, f, rv?.at ?? { from: '', to: null }) : null
  const lo = sel ? Math.min(sel.a, sel.b) : -1
  const hi = sel ? Math.max(sel.a, sel.b) : -1
  const commented = new Set<number>()
  for (const c of rv?.comments ?? []) for (let i = c.first; i <= c.last; i++) commented.add(i)
  const after = new Map<number, ReviewComment[]>()
  for (const c of rv?.comments ?? []) after.set(c.last, [...(after.get(c.last) ?? []), c.c])
  const gutter = (l: AnchorLine & { i: number; hunk: number }) =>
    rv
      ? {
          onPointerDown: (e: React.PointerEvent) => {
            if (e.button !== 0) return
            e.preventDefault()
            dragging.current = true
            setDraft(null)
            setSel({ a: l.i, b: l.i, hunk: l.hunk })
          },
          onPointerEnter: () => {
            const x = selRef.current
            if (dragging.current && x && x.hunk === l.hunk) setSel({ ...x, b: l.i })
          }
        }
      : {}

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
        <Hint label={st.label}>
          <span className={['w-3 shrink-0 text-center font-mono text-[11px] font-semibold', st.cls].join(' ')}>{st.letter}</span>
        </Hint>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono">
          <span className="truncate text-fg">{f.path.slice(slash + 1)}</span>
          <span className="min-w-0 truncate text-[11px] text-fg-3" dir="rtl">
            {f.oldPath && f.status === 'renamed' ? `${f.oldPath} →` : f.path.slice(0, Math.max(0, slash))}
          </span>
        </span>
        {rv && rv.comments.length > 0 && (
          <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-brand">
            <MessageSquareCode size={11} />
            {rv.comments.length}
          </span>
        )}
        <span className="shrink-0 font-mono text-[11px]">
          {f.added > 0 && <span className="text-[var(--ok-text)]">+{f.added}</span>} {f.removed > 0 && <span className="text-[var(--bad-text)]">−{f.removed}</span>}
        </span>
        {f.status !== 'deleted' && (
          <span className="opacity-0 group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
            <ReaderButton label="Open file" onClick={() => openFile(s.id, abs, firstChange)}>
              <FileSymlink size={12} />
            </ReaderButton>
          </span>
        )}
        {rv && rv.viewed != null && (
          <button
            data-viewed={rv.viewed}
            onClick={(e) => {
              e.stopPropagation()
              setOpen(!!rv.viewed)
              rv.onViewed()
            }}
            className={[
              'flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] transition-colors hover:bg-surface-2',
              rv.viewed ? 'text-fg-2' : 'text-fg-3 hover:text-fg-2'
            ].join(' ')}
          >
            {rv.viewed ? <SquareCheck size={12} className="text-brand" /> : <Square size={12} />}
            Viewed
          </button>
        )}
      </div>
      {open &&
        (f.binary ? (
          <div className="px-8 pb-2 text-[11.5px] text-fg-3">Binary file</div>
        ) : !lines.length ? (
          <div className="px-8 pb-2 text-[11.5px] text-fg-3">{f.status === 'renamed' ? 'Renamed, same content' : 'Empty file'}</div>
        ) : (
          <div className={['side-diff', rv ? 'reviewing' : ''].join(' ')}>
            {shown.map((l, k) =>
              l.kind === 'hunk' ? (
                <div key={k} className="sd sd-hunk">
                  <span className="sd-n" />
                  <span className="sd-n" />
                  <span className="sd-t">{l.text}</span>
                </div>
              ) : (
                <Fragment key={k}>
                  <div
                    data-row={l.i}
                    className={['sd', `sd-${l.kind}`, l.i >= lo && l.i <= hi ? 'sd-sel' : '', commented.has(l.i) ? 'sd-cm' : ''].join(' ')}
                  >
                    <span className="sd-n" {...gutter(l)}>
                      {l.old ?? ''}
                    </span>
                    <span className="sd-n" {...gutter(l)}>
                      {l.new ?? ''}
                    </span>
                    <span className="sd-t">
                      <span className="sd-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                      {l.text}
                    </span>
                  </div>
                  {rv &&
                    after.get(l.i)?.map((c) => (
                      <div key={c.n} className="sd-note">
                        <CommentCard review={rv.review!} c={c} flash={rv.flash?.n === c.n ? rv.flash.at : undefined} />
                      </div>
                    ))}
                  {rv && draft && (draftPlace ? draftPlace.last === l.i : hi === l.i) && (
                    <div className="sd-note">
                      <CommentEditor
                        label={where(draft) + (draft.side === 'old' ? ' (before the change)' : '')}
                        onCancel={() => {
                          setDraft(null)
                          setSel(null)
                        }}
                        onSave={(body, kind) => {
                          rv.onComment(draft, body, kind)
                          setDraft(null)
                          setSel(null)
                        }}
                      />
                    </div>
                  )}
                </Fragment>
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
