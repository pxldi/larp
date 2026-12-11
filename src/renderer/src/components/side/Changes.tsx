import { ChevronLeft, ChevronRight, FileSymlink, MessageSquareCode, Plus, RotateCw, SquareCheck, Square } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Changes as ChangesData, DiffFile, DiffStatus, RepoText, Revisions } from '../../../../../shared/files.mts'
import type { Session } from '../../../../../shared/protocol'
import {
  type Anchor,
  type Anchored,
  type AnchorLine,
  anchorOf,
  type AnchorState,
  type CommentKind,
  diffHash,
  locate,
  openCount as countOpen,
  pendingOf,
  placeComment,
  placeInView,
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
import { makeReview, saveReview, sendReview, useReviews, withComment } from '@/lib/reviews'
import { toast } from 'sonner'
import { openFile, setSide, type SideState, useSessionRefresh } from '@/lib/sidepanel'
import { RangePicker } from './RangePicker'
import { RepoSwitch } from './RepoSwitch'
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
  // The repository shown: one picked in the head, else the session's own folder (null to main).
  const own = s.worktree?.path ?? s.dir
  const root = state.root && state.root !== own ? state.root : null
  const here = root ?? own
  const [revs, setRevs] = useState<Revisions | null>(null)
  /** The working copy view as a range: its base, and the commits since. */
  const [wt, setWt] = useState<{ range: ReviewRange; commits: Rev[] } | null>(null)
  const [rangeCommits, setRangeCommits] = useState<Rev[] | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    setRevs(null)
    setWt(null)
  }, [root])
  useEffect(() => {
    let live = true
    window.files.revisions(s.id, root).then((r) => live && setRevs(r), () => {})
    window.files.resolve(s.id, { kind: 'worktree' }, root).then((r) => live && setWt('error' in r ? null : r), () => {})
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
  const key = `${root ?? ''}|${ends ? `${ends.from}..${ends.to ?? 'wc'}` : 'worktree'}`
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

  // The reviews of the repository shown: each keeps the folder it was made in.
  const allReviews = useReviews(s.id)
  const reviews = useMemo(() => allReviews.filter((r) => (r.root || own) === here), [allReviews, own, here])
  // Review fixes shows its review's comments on what happened since; any other range has a review of its own.
  const fixes = cur?.kind === 'fixes'
  const review = cur ? (reviews.find((r) => (fixes ? r.id === cur.review : rangeKey(r.range) === rangeKey(cur))) ?? null) : null
  const ensure = (): Review | null =>
    review ??
    (cur && !fixes && revs?.vcs && shown ? makeReview(s.id, { vcs: revs.vcs, root: shown.root ?? here, range: cur, head: cur.to ?? revs.revs[0]?.node ?? cur.from }) : null)
  /** Comments can be made here: a repository, and a diff to make them on. */
  const canReview = !!revs?.vcs && !!at && !fixes
  // The toggle counts this view's review, or every review of the session when this view has none.
  const openCount = countOpen(review ? [review] : reviews)
  /** The commit the working copy is on now: a review made against an older one has fixes to look at. */
  const headNow = revs?.revs[0]?.node ?? null
  const showFixes = (r: Review): void =>
    void window.files.resolve(s.id, { kind: 'fixes', a: r.head, review: r.id }, root).then((x) => {
      if (!('error' in x)) setSide(s.id, () => ({ range: x.range, step: null, reviewing: true }))
    })
  const hasFixes = (r: Review): boolean => r.comments.length > 0 && (r.head !== headNow || r.comments.some((c) => c.sent != null))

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
  // Review fixes: each comment found again in its file as it is now (a renamed file under its new name).
  const [now, setNow] = useState<Map<number, Anchored & { path: string }> | null>(null)
  // The last map stays until the next one arrives (a save or a refresh tick must not unplace the comments);
  // it goes only when the view shows another review or repository.
  const nowFor = useRef('')
  // A diff that ends at the working copy can change under a comment: there each comment is looked up in its
  // file as it is now too, so one whose lines changed shows where they went, or as outdated when they are gone.
  const live = reviewing && (fixes || at?.to === null)
  useEffect(() => {
    const id = live && review ? `${review.id}|${root ?? ''}` : ''
    if (id !== nowFor.current) {
      nowFor.current = id
      setNow(null)
    }
    if (!live || !review?.comments.length || !shown?.root) return
    let on = true
    const pathOf = (c: ReviewComment): string => shown.files.find((f) => f.status === 'renamed' && f.oldPath === c.path)?.path ?? c.path
    const paths = [...new Set(review.comments.map(pathOf))]
    const textOf = (v: RepoText): string | null | undefined => (v.kind === 'text' ? v.text : v.kind === 'missing' ? null : undefined)
    Promise.all([
      Promise.all(paths.map((p) => window.files.text(s.id, p, root).then((v) => [p, textOf(v)] as const))),
      // The comments' files at the review's head: where its lines were when the review was made.
      Promise.all([...new Set(review.comments.map((c) => c.path))].map((p) => window.files.show(s.id, review.head, p, root).then((t) => [p, t] as const)))
    ]).then(([got, then]) => {
      if (!on) return
      const texts = new Map(got)
      const heads = new Map(then)
      const out = new Map<number, Anchored & { path: string }>()
      for (const c of review.comments) {
        // A file it cannot read as text (too large, binary) leaves the comment unplaced, not gone.
        const a = locate(c, texts.get(pathOf(c)), heads.get(c.path))
        if (a) out.set(c.n, { ...a, path: pathOf(c) })
      }
      setNow(out)
    })
    return () => void (on = false)
  }, [live, review, shown, root])
  const placedAll = useMemo(() => {
    const out = new Map<number, { path: string; first: number; last: number; state: AnchorState }>()
    if (!review || !at) return out
    for (const c of review.comments)
      for (const f of files) {
        const p = placeInView(c, f, at, now?.get(c.n), fixes)
        if (p) {
          out.set(c.n, { path: f.path, ...p })
          break
        }
      }
    return out
  }, [review, files, at?.from, at?.to, now, fixes])
  /** Outside Review fixes: comments whose lines are gone from the working copy, by the file they sit in. */
  const outdated = useMemo(() => {
    const out = new Map<string, ReviewComment[]>()
    if (!review || fixes || at?.to !== null || !now) return out
    for (const c of review.comments) {
      const a = now.get(c.n)
      if (placedAll.has(c.n) || a?.state !== 'gone') continue
      const f = files.find((x) => x.path === a.path || x.path === c.path)
      if (f) out.set(f.path, [...(out.get(f.path) ?? []), c])
    }
    return out
  }, [review, fixes, at?.to, now, placedAll, files])
  /** What the comment list says about where comments sit: everything in Review fixes, else only what moved or went. */
  const listAnchors = useMemo(() => {
    if (!now || fixes) return now
    const out = new Map<number, Anchored & { path: string }>()
    for (const [n, a] of now) if (a.state !== 'here' && !(placedAll.get(n)?.state === 'here')) out.set(n, a)
    return out
  }, [now, fixes, placedAll])
  const jumpTo = (c: ReviewComment): void => {
    const now = Date.now()
    setFlash({ n: c.n, at: now })
    if (!placedAll.has(c.n)) {
      // The panel this view is in: a pane may keep another copy of the session's panel, hidden.
      const row = [...document.querySelectorAll(`[data-side-panel="${s.id}"] [data-comment-row="${c.n}"]`)].find((e) => e.checkVisibility())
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
        } else if (e.key === 'ArrowDown' && t === e.currentTarget && canReview) {
          // From the panel itself onto its first line, where C comments.
          const row = e.currentTarget.querySelector<HTMLElement>('.side-diff [data-row]')
          if (row) {
            e.preventDefault()
            row.focus()
          }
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
          fixes={reviews.filter(hasFixes)}
          onPick={(r) => setSide(s.id, () => ({ range: r?.range ?? null, step: null, ...(r?.range.kind === 'fixes' ? { reviewing: true } : {}) }))}
        />
        {revs?.vcs && (
        <Hint
          label={
            (reviewing ? 'Leave review mode' : 'Review: comment on lines and send the comments to the session') +
            (openCount ? ` · ${openCount} open ${openCount === 1 ? 'comment' : 'comments'}` : '')
          }
        >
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
            {reviewing ? 'Review' : null}
            {openCount > 0 && (
              <span data-open-count={openCount} data-zen-hide className={['rounded px-1 text-[10px] leading-[15px]', reviewing ? 'bg-brand text-on-brand' : 'bg-surface-2 text-fg-2'].join(' ')}>
                {openCount}
              </span>
            )}
          </button>
        </Hint>
        )}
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
      {reviewing && !review?.comments.length && shown && files.length > 0 && (
        <div className="shrink-0 border-b border-line bg-brand-soft/60 px-3 py-1.5 text-[11.5px] text-fg-2">
          Click a line number or its + to comment on that line; drag or Shift+click for several. On a line: ↑ ↓ to move, C to comment, Esc to cancel.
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
                onStart={canReview && !reviewing ? () => setSide(s.id, () => ({ reviewing: true })) : null}
                rv={
                  reviewing && at
                    ? {
                        review,
                        at,
                        alone: !review || !pendingOf(review).length,
                        outdated: outdated.get(f.path) ?? [],
                        comments: mine.map((c) => ({ c, ...placedAll.get(c.n)!, now: (at.to === null && now?.get(c.n)) || null })),
                        // Ticks belong to the review's own range, not to the fixes on it.
                        viewed: step == null && !fixes ? (review?.viewed[f.path] === diffHash(f) ? true : false) : null,
                        flash: flash && mine.some((c) => c.n === flash.n) ? flash : null,
                        onViewed: () => {
                          const r = ensure()
                          if (!r) return
                          const viewed = { ...r.viewed }
                          if (viewed[f.path] === diffHash(f)) delete viewed[f.path]
                          else viewed[f.path] = diffHash(f)
                          saveReview({ ...r, viewed })
                        },
                        onComment: (anchor, body, kind, now) => {
                          const r = ensure()
                          if (!r) return
                          const next = withComment(r, { ...anchor, body, kind, at })
                          saveReview(next)
                          // Ctrl+Enter with nothing else pending: this one comment goes in as a review of its own.
                          if (now)
                            sendReview(next, [r.next], { followUp: r.comments.some((c) => c.sent != null) }).then(
                              (x) => x.state === 'sent' && toast('Comment sent to the session'),
                              (e: Error) => toast.error('Could not send the comment', { description: e.message })
                            )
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
      {reviewing && review && review.comments.length > 0 && (
        <CommentList
          review={review}
          placed={new Set(placedAll.keys())}
          anchors={listAnchors}
          root={shown?.root ?? null}
          onJump={jumpTo}
          flash={flash}
          onFixes={!fixes && hasFixes(review) ? () => showFixes(review) : null}
          onBack={fixes ? () => setSide(s.id, () => ({ range: review.range.kind === 'worktree' ? null : review.range, step: null })) : null}
          stopped={!s.running || !!s.archived}
        />
      )}
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[12.5px] text-fg-3">{text}</div>
}

interface ReviewProps {
  review: Review | null
  at: Ends
  /** This file's comments, the rows they cover (indexes into rowsOf) and how they sit there. */
  comments: { c: ReviewComment; first: number; last: number; state: AnchorState; now: Anchored | null }[]
  /** Ticked as viewed; null where ticks do not apply (one step of a range). */
  viewed: boolean | null
  flash: { n: number; at: number } | null
  /** Nothing else waits to be sent: a new comment may go in at once (Ctrl+Enter), as a review of one. */
  alone: boolean
  /** This file's comments whose lines are gone from the working copy. */
  outdated: ReviewComment[]
  onViewed: () => void
  /** `now`: send it into the session at once, as a review of one. */
  onComment: (a: Anchor, body: string, kind: CommentKind, now: boolean) => void
}

function FileDiff({
  s,
  f,
  root,
  open: initial,
  focusAt,
  rv,
  onStart
}: {
  s: Session
  f: DiffFile
  root: string | null
  open: boolean
  focusAt?: number
  rv: ReviewProps | null
  /** Not in review mode yet: starting a comment switches it on. */
  onStart: (() => void) | null
}) {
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

  // ---- Review: picking lines in the gutter (or the + on a line, or the keys), the editor, the comments under their lines
  const [sel, setSelState] = useState<{ a: number; b: number; hunk: number } | null>(null)
  const selRef = useRef(sel)
  const setSel = (x: typeof sel): void => {
    selRef.current = x
    setSelState(x)
  }
  const [draft, setDraft] = useState<Anchor | null>(null)
  const dragging = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const can = !!rv || !!onStart
  const rowEl = (i: number): HTMLElement | null => body.current?.querySelector<HTMLElement>(`[data-row="${i}"]`) ?? null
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
  /** Opens the editor on rows a..b (one hunk), switching review mode on first when it is off. */
  const startOn = (a: number, b: number, hunk: number): void => {
    if (!rv) onStart?.()
    setSel({ a, b, hunk })
    setDraft(anchorOf(f, rows, Math.min(a, b), Math.max(a, b)))
  }
  /** Back on the last line of what was commented, so the keys go on from there. */
  const done = (): void => {
    const last = draftPlace?.last ?? hi
    setDraft(null)
    setSel(null)
    if (last >= 0) requestAnimationFrame(() => rowEl(last)?.focus({ preventScroll: true }))
  }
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
  // How each comment sits here, with the line numbers it has now (from the diff when no current text was read).
  const after = new Map<number, { c: ReviewComment; at: Pick<Anchored, 'state' | 'start' | 'end'> }[]>()
  for (const x of rv?.comments ?? []) {
    const no = (i: number): number | null => (x.c.side === 'new' ? rows[i]?.new : rows[i]?.old) ?? null
    const at = x.now ?? { state: x.state, start: no(x.first) ?? x.c.start, end: no(x.last) ?? x.c.end }
    after.set(x.last, [...(after.get(x.last) ?? []), { c: x.c, at }])
  }
  // A press picks the line and a drag over the gutter more of its hunk; Shift with a line already picked in the
  // same hunk picks everything between. The editor opens on release.
  const press = (l: AnchorLine & { i: number; hunk: number }) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    rowEl(l.i)?.focus({ preventScroll: true })
    if (!rv) onStart?.()
    const x = selRef.current
    dragging.current = true
    setDraft(null)
    if (e.shiftKey && x && x.hunk === l.hunk) setSel({ a: x.a, b: l.i, hunk: l.hunk })
    else setSel({ a: l.i, b: l.i, hunk: l.hunk })
  }
  const gutter = (l: AnchorLine & { i: number; hunk: number }) =>
    can
      ? {
          onPointerDown: press(l),
          onPointerEnter: () => {
            const x = selRef.current
            if (dragging.current && x && x.hunk === l.hunk) setSel({ ...x, b: l.i })
          }
        }
      : {}
  /** The rows of the whole panel in order, for ↑ and ↓ across files. */
  const panelRows = (from: HTMLElement): HTMLElement[] => [...(from.closest('[data-changes]')?.querySelectorAll<HTMLElement>('.side-diff [data-row]') ?? [])]
  const onRowKey = (l: AnchorLine & { i: number; hunk: number }) => (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const d = e.key === 'ArrowDown' ? 1 : -1
      if (e.shiftKey) {
        // Shift: the pick grows or shrinks by a line, inside the hunk.
        const x = selRef.current && selRef.current.hunk === l.hunk ? selRef.current : { a: l.i, b: l.i, hunk: l.hunk }
        const next = lines.find((r) => r.kind !== 'hunk' && r.i === x.b + d && r.hunk === l.hunk) as (AnchorLine & { i: number }) | undefined
        if (!next) return
        setDraft(null)
        setSel({ ...x, b: next.i })
        rowEl(next.i)?.focus()
        return
      }
      setSel(null)
      const list = panelRows(e.currentTarget)
      list[list.indexOf(e.currentTarget) + d]?.focus()
      list[list.indexOf(e.currentTarget) + d]?.scrollIntoView({ block: 'nearest' })
    } else if ((e.key === 'c' || e.key === 'C') && !e.shiftKey) {
      e.preventDefault()
      e.stopPropagation()
      const x = selRef.current
      if (x && x.hunk === l.hunk && l.i >= Math.min(x.a, x.b) && l.i <= Math.max(x.a, x.b)) startOn(x.a, x.b, x.hunk)
      else startOn(l.i, l.i, l.hunk)
    } else if (e.key === 'Escape' && (selRef.current || draft)) {
      e.preventDefault()
      e.stopPropagation()
      setDraft(null)
      setSel(null)
    }
  }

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
            <ReaderButton label="Open file" hint onClick={() => openFile(s.id, abs, firstChange)}>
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
          <div ref={body} className={['side-diff', rv ? 'reviewing' : '', can ? 'commentable' : ''].join(' ')}>
            {rv && rv.outdated.length > 0 && (
              <div data-outdated={f.path} className="sd-note">
                <div className="mt-1.5 text-[11px] font-medium text-fg-3">Outdated: the lines these were made on are gone</div>
                {rv.outdated.map((c) => (
                  <CommentCard key={c.n} review={rv.review!} c={c} state={{ state: 'gone', start: c.start, end: c.end }} flash={rv.flash?.n === c.n ? rv.flash.at : undefined} />
                ))}
              </div>
            )}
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
                    tabIndex={can ? -1 : undefined}
                    onKeyDown={can ? onRowKey(l) : undefined}
                    className={['sd', `sd-${l.kind}`, l.i >= lo && l.i <= hi ? 'sd-sel' : '', commented.has(l.i) ? 'sd-cm' : ''].join(' ')}
                  >
                    <span className="sd-n" {...gutter(l)}>
                      {l.old ?? ''}
                    </span>
                    <span className="sd-n" {...gutter(l)}>
                      {l.new ?? ''}
                    </span>
                    <span className="sd-t">
                      {can && (
                        <button data-line-comment tabIndex={-1} aria-label="Comment on this line" className="sd-plus" onPointerDown={press(l)}>
                          <Plus size={11} strokeWidth={2.6} />
                        </button>
                      )}
                      <span className="sd-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                      {l.text}
                    </span>
                  </div>
                  {rv &&
                    after.get(l.i)?.map(({ c, at }) => (
                      <div key={c.n} className="sd-note">
                        <CommentCard review={rv.review!} c={c} state={at} flash={rv.flash?.n === c.n ? rv.flash.at : undefined} />
                      </div>
                    ))}
                  {rv && draft && (draftPlace ? draftPlace.last === l.i : hi === l.i) && (
                    <div className="sd-note">
                      <CommentEditor
                        label={where(draft) + (draft.side === 'old' ? ' (before the change)' : '')}
                        onCancel={done}
                        onSave={(body, kind) => {
                          rv.onComment(draft, body, kind, false)
                          done()
                        }}
                        onSend={
                          rv.alone
                            ? (body, kind) => {
                                rv.onComment(draft, body, kind, true)
                                done()
                              }
                            : undefined
                        }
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
