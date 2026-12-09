// The range picker in the Changes tab's head: the working copy against the base branch (the view Changes always
// had), one commit, several commits, or a commit and everything after it. Recent commits to click, and a
// field for a range as git or hg would take it.
import { ChevronDown, GitBranch, GitCommitHorizontal, ListChecks } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import type { Revisions } from '../../../../../shared/files.mts'
import { isOpen, type RangePick, type Review, type ReviewRange, type Rev } from '../../../../../shared/review.mts'
import { Hint } from '@/components/ui/tooltip'

/** "3 h", "2 d": how long ago, short. */
export function ago(ms: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - ms) / 60_000))
  if (m < 60) return `${m} min`
  if (m < 60 * 24) return `${Math.round(m / 60)} h`
  if (m < 60 * 24 * 60) return `${Math.round(m / 1440)} d`
  return `${Math.round(m / 43200)} mo`
}

export function RangePicker({
  session,
  root,
  revs,
  range,
  commits,
  base,
  fixes,
  onPick
}: {
  session: string
  /** The repository shown, when not the session's own (FilesApi). */
  root: string | null
  revs: Revisions | null
  /** The range shown; null: the working copy against the base. */
  range: ReviewRange | null
  /** The commits of the range shown, oldest first. */
  commits: Rev[]
  /** What the trigger says in the working copy view: the branch against its base, as Changes always said. */
  base: { branch: string | null; ref: string; commit: string } | null
  /** Reviews with fixes to look at: commits since their head, or comments sent. */
  fixes: Review[]
  onPick: (r: { range: ReviewRange; commits: Rev[] } | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** The commit a shift-click counts from. */
  const anchor = useRef<string | null>(null)
  useEffect(() => {
    if (!open) return
    setError(null)
    anchor.current = range?.kind === 'commit' ? range.to : null
  }, [open, range])

  const pick = async (p: RangePick): Promise<void> => {
    if (p.kind === 'worktree') {
      onPick(null)
      setOpen(false)
      return
    }
    setBusy(true)
    const r = await window.files.resolve(session, p, root).catch((e: Error) => ({ error: e.message }))
    setBusy(false)
    if ('error' in r) return setError(r.error)
    onPick(r)
    setOpen(false)
  }
  const list = revs?.revs ?? []
  const inRange = new Set(range ? commits.map((c) => c.node) : [])
  const click = (c: Rev, e: React.MouseEvent): void => {
    const from = anchor.current
    if (e.shiftKey && from && from !== c.node) {
      // The older of the two starts the range; the list runs newest first.
      const i = list.findIndex((x) => x.node === from)
      const j = list.findIndex((x) => x.node === c.node)
      if (i >= 0 && j >= 0) return void pick({ kind: 'range', a: list[Math.max(i, j)].node, b: list[Math.min(i, j)].node })
    }
    anchor.current = c.node
    void pick({ kind: 'commit', a: c.node })
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Hint label={open ? null : 'Choose what to diff'}>
        <Popover.Trigger asChild>
          <button
            data-range-trigger
            className="flex h-6 min-w-0 items-center gap-1 truncate rounded-md px-1.5 text-[11px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2 data-[state=open]:bg-surface-2 data-[state=open]:text-fg"
          >
            {range ? (
              <>
                {range.kind === 'fixes' ? <ListChecks size={12} className="shrink-0 text-brand" /> : <GitCommitHorizontal size={12} className="shrink-0" />}
                <span className="truncate">{range.label.replace(/^the /, '')}</span>
              </>
            ) : base ? (
              <>
                <GitBranch size={11} className="shrink-0" />
                <span className="truncate">
                  {base.branch ?? 'HEAD'} against <span className="font-mono">{base.ref}</span> · <span className="font-mono">{base.commit}</span>
                </span>
              </>
            ) : (
              <span className="truncate">Working copy</span>
            )}
            <ChevronDown size={11} className="shrink-0 opacity-70" />
          </button>
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Content
          data-range-picker
          align="end"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 flex max-h-[min(560px,var(--radix-popover-content-available-height))] w-[380px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-line bg-surface text-fg shadow-[var(--shadow-lift)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <form
            className="border-b border-line p-2"
            onSubmit={(e) => {
              e.preventDefault()
              void pick({ kind: 'text', text })
            }}
          >
            <input
              autoFocus
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setError(null)
              }}
              spellCheck={false}
              placeholder={revs?.vcs === 'hg' ? 'A revision, a revset, A..B or A..' : 'A commit, A..B or A..'}
              className="h-8 w-full rounded-lg border border-line bg-surface-2/60 px-2.5 font-mono text-[12px] text-fg outline-none placeholder:font-sans placeholder:text-fg-3 focus:border-[var(--ring)]"
            />
            <div className={['px-0.5 pt-1.5 text-[11px]', error ? 'text-[var(--bad-text)]' : 'text-fg-3'].join(' ')}>
              {error ?? (busy ? 'Looking it up …' : 'A..B: the commits after A up to B. A..: everything after A, uncommitted changes too.')}
            </div>
          </form>
          <div className="min-h-0 overflow-y-auto p-1">
            <button
              data-range-worktree
              onClick={() => void pick({ kind: 'worktree' })}
              className={['flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors hover:bg-surface-2', !range ? 'bg-surface-2 text-fg' : 'text-fg-2'].join(' ')}
            >
              <GitBranch size={12} className="shrink-0 text-fg-3" />
              <span className="min-w-0 flex-1 truncate">
                Working copy{revs?.base ? <> against <span className="font-mono">{revs.base.ref}</span></> : null}
              </span>
              <span className="shrink-0 text-[11px] text-fg-3">uncommitted too</span>
            </button>
            {fixes.slice(0, 3).map((r) => {
              const on = range?.kind === 'fixes' && range.review === r.id
              const open = r.comments.filter((c) => isOpen(c.status)).length
              return (
                <button
                  key={r.id}
                  data-range-fixes={r.id}
                  onClick={() => void pick({ kind: 'fixes', a: r.head, review: r.id })}
                  className={['flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors hover:bg-surface-2', on ? 'bg-surface-2 text-fg' : 'text-fg-2'].join(' ')}
                >
                  <ListChecks size={12} className="shrink-0 text-brand" />
                  <span className="min-w-0 flex-1 truncate">
                    Review fixes for <span className="font-mono">{r.id}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-fg-3">
                    since <span className="font-mono">{r.head.slice(0, 7)}</span> · {open} open
                  </span>
                </button>
              )
            })}
            {revs?.error && <div className="px-2 py-3 text-[12px] text-fg-3">{revs.error}</div>}
            {list.length > 0 && <div className="px-2 pt-2 pb-1 text-[10.5px] font-medium tracking-wide text-fg-3 uppercase">Recent commits</div>}
            {list.map((c) => {
              const isBase = revs?.base?.node === c.node
              const on = inRange.has(c.node)
              return (
                <div key={c.node}>
                  {isBase && (
                    <div className="flex items-center gap-2 px-2 py-1 text-[10.5px] text-fg-3">
                      <span className="h-px flex-1 bg-line" />
                      where the work left <span className="font-mono">{revs!.base!.ref}</span>
                      <span className="h-px flex-1 bg-line" />
                    </div>
                  )}
                  <div
                    role="button"
                    data-rev={c.node}
                    onClick={(e) => click(c, e)}
                    className={[
                      'group/rev flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[12px] transition-colors select-none',
                      on ? 'bg-brand-soft text-fg' : 'text-fg-2 hover:bg-surface-2'
                    ].join(' ')}
                  >
                    <span className={['w-[7ch] shrink-0 truncate font-mono text-[11px]', on ? 'text-brand' : 'text-fg-3'].join(' ')}>{c.short.slice(0, 7)}</span>
                    <span className="min-w-0 flex-1 truncate">{c.subject}</span>
                    <span className="shrink-0 text-[11px] text-fg-3 group-hover/rev:hidden">{ago(c.date)}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        void pick({ kind: 'since', a: c.node })
                      }}
                      className="hidden h-6 shrink-0 rounded-md border border-line bg-surface px-1.5 text-[11px] text-fg-2 group-hover/rev:block hover:text-fg"
                    >
                      Since here
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {list.length > 0 && (
            <div className="border-t border-line px-3 py-2 text-[11px] leading-[18px] text-fg-3">
              Click a commit. <Key>Shift</Key>-click a second one for the commits between.
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-block h-[18px] rounded border border-line bg-surface-2 px-1 font-sans text-[10.5px] leading-[16px] text-fg-3">{children}</kbd>
}
