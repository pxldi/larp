// The review parts of the Changes tab: the comment editor under the lines it is about, a comment as it shows in
// the diff, and the list of all comments with "Send review". After the session answered, each comment gets an
// outcome (done, discuss further, resolved), and Review fixes shows where it sits on the code now.
import { ArrowLeft, Ban, Bot, Check, CheckCheck, ChevronRight, Copy, CornerDownRight, Ellipsis, FileSymlink, Hourglass, ListChecks, MessageSquareCode, MessagesSquare, NotebookPen, Pencil, Reply, RotateCcw, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  type Anchored,
  type AnchorState,
  type CommentKind,
  type CommentStatus,
  isOpen,
  KINDS,
  REPLY_MAX,
  type Review,
  type ReviewComment,
  type ReviewReply,
  reviewHeader,
  reviewMessage,
  reviewText,
  STATUS_LABEL,
  where
} from '../../../../../shared/review.mts'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Hint } from '@/components/ui/tooltip'
import { ago } from '@/lib/session'
import { addQuote } from '@/lib/quotes'
import { cancelSend, openChanges, saveReview, sendReview, useHeld } from '@/lib/reviews'
import { openFile } from '@/lib/sidepanel'
import { ReaderButton } from './Reader'
import { Reveal } from '../Reveal'

export const KIND_STYLE: Record<CommentKind, { label: string; cls: string }> = {
  issue: { label: 'Issue', cls: 'text-[var(--bad-text)]' },
  question: { label: 'Question', cls: 'text-[var(--blue)]' },
  nit: { label: 'Nit', cls: 'text-fg-3' }
}

export function RBadge({ n, className }: { n: number; className?: string }) {
  return <span className={['shrink-0 rounded bg-brand-soft px-1 font-mono text-[11px] font-semibold text-brand', className ?? ''].join(' ')}>R{n}</span>
}

/** The editor under the lines picked in the gutter. Ctrl+Enter saves, Escape cancels. */
export function CommentEditor({
  initial,
  kind: initialKind,
  label,
  onSave,
  onSend,
  onCancel,
  reply
}: {
  initial?: string
  kind?: CommentKind
  /** Where it goes: `src/a.ts:12–14`. */
  label: string
  onSave: (body: string, kind: CommentKind) => void
  /**
   * A new comment with nothing else waiting to be sent: it can go into the session at once, as a review of one.
   * Ctrl+Enter then sends it; without this, Ctrl+Enter adds it to the review.
   */
  onSend?: (body: string, kind: CommentKind) => void
  onCancel: () => void
  /** A reply under a comment: no kind to pick. */
  reply?: boolean
}) {
  const [body, setBody] = useState(initial ?? '')
  const [kind, setKind] = useState<CommentKind>(initialKind ?? 'issue')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    box.current?.focus()
    box.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const save = (): void => {
    if (body.trim()) onSave(body.trim(), kind)
  }
  const sendNow = (): void => {
    if (body.trim()) onSend?.(body.trim(), kind)
  }
  return (
    <div data-comment-editor className="review-card my-1.5 rounded-lg border border-[var(--ring)] bg-surface p-2 font-sans shadow-[var(--shadow-card)]">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-fg-3">
        <span className="min-w-0 flex-1 truncate font-mono">{label}</span>
        {!reply && (
        <span className="flex rounded-md bg-[var(--border)] p-px">
          {KINDS.map((k) => (
            <button
              key={k}
              data-kind={k}
              onClick={() => setKind(k)}
              className={[
                'h-[22px] rounded-[5px] px-2 text-[11px] font-medium transition-colors',
                k === kind ? `bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.15)] ${KIND_STYLE[k].cls}` : 'text-fg-3 hover:text-fg-2'
              ].join(' ')}
            >
              {KIND_STYLE[k].label}
            </button>
          ))}
        </span>
        )}
      </div>
      <textarea
        ref={box}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            if (onSend) sendNow()
            else save()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          }
        }}
        rows={reply ? 2 : 3}
        maxLength={reply ? REPLY_MAX : undefined}
        placeholder={reply ? 'Your reply. Markdown works.' : 'What should change here? Markdown works.'}
        className="block max-h-[240px] min-h-[64px] w-full resize-y rounded-md border border-line bg-surface-2/50 px-2 py-1.5 text-[12.5px] leading-[1.5] whitespace-pre-wrap text-fg outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <span data-editor-keys className="mr-auto truncate text-[11px] text-fg-3">
          {onSend ? 'Ctrl+Enter sends it now · Esc cancels' : reply || initial ? 'Ctrl+Enter · Esc cancels' : 'Ctrl+Enter adds it to the review · Esc cancels'}
        </span>
        <button onClick={onCancel} className="h-7 shrink-0 rounded-md px-2.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">
          Cancel
        </button>
        <button
          data-comment-save
          disabled={!body.trim()}
          onClick={save}
          className={[
            'h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium transition-opacity disabled:opacity-40',
            onSend ? 'border border-line text-fg-2 hover:bg-surface-2 hover:text-fg' : 'bg-brand text-on-brand'
          ].join(' ')}
        >
          {reply ? 'Reply' : initial ? 'Save' : onSend ? 'Start a review' : 'Add to review'}
        </button>
        {onSend && (
          <button
            data-comment-send
            disabled={!body.trim()}
            onClick={sendNow}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-brand px-2.5 text-[12px] font-medium text-on-brand transition-opacity disabled:opacity-40"
          >
            <Send size={12} /> Send now
          </button>
        )}
      </div>
    </div>
  )
}

/** How an outcome reads: its colour in the card and the list. */
export const STATUS_STYLE: Record<CommentStatus, string> = {
  open: 'text-fg-3',
  discuss: 'text-[var(--warn-text)]',
  addressed: 'text-[var(--blue)]',
  wontfix: 'text-[var(--amber)]',
  done: 'text-[var(--ok-text)]',
  resolved: 'text-fg-3'
}

/** Comments folded to their header line (session|review|R number); kept while the app runs, so a tab switch keeps them. */
const FOLDED = new Set<string>()

/** How a comment sits on the code now, in a few words. */
export function stateLabel(a: Pick<Anchored, 'state' | 'start' | 'end'>, c: Pick<ReviewComment, 'start' | 'end'>): string {
  const lines = (x: { start: number; end: number }): string => (x.start === x.end ? `:${x.start}` : `:${x.start}–${x.end}`)
  if (a.state === 'here') return 'in place'
  if (a.state === 'moved') return `moved ${lines(c)} → ${lines(a)}`
  if (a.state === 'changed') return 'changed since comment'
  return 'outdated'
}

const STATE_CLS: Record<AnchorState, string> = {
  here: 'text-fg-3',
  moved: 'text-[var(--blue)]',
  changed: 'text-[var(--warn-text)]',
  gone: 'text-fg-3 italic'
}

/** The lines a comment was made on, as they were. */
function Quote({ c }: { c: ReviewComment }) {
  if (!c.lines.length) return null
  return (
    <div data-comment-quote className="side-diff mt-1.5 overflow-x-auto rounded-md border border-line py-0.5">
      {c.lines.map((l, i) => (
        <div key={i} className={['sd', `sd-${l.kind}`].join(' ')}>
          <span className="sd-t">
            <span className="sd-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
            {l.text}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Done, Discuss further and Resolve: the outcome once the session answered. A second click opens it again. */
function Outcomes({ c, put }: { c: ReviewComment; put: (status: CommentStatus) => void }) {
  const opts: { s: CommentStatus; label: string; icon: React.ReactNode; hint: string }[] = [
    { s: 'done', label: 'Done', icon: <CheckCheck size={12} />, hint: 'Fixed as asked' },
    { s: 'discuss', label: 'Discuss further', icon: <MessagesSquare size={12} />, hint: 'Goes into the follow-up message' },
    { s: 'resolved', label: 'Resolve', icon: <Check size={12} />, hint: 'Settled without a fix' }
  ]
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {opts.map((o) => {
        const on = c.status === o.s
        return (
          <Hint key={o.s} label={on ? 'Open it again' : o.hint}>
            <button
              data-outcome={o.s}
              aria-pressed={on}
              onClick={() => put(on ? 'open' : o.s)}
              className={[
                'flex h-6 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium transition-colors',
                on ? `border-current bg-surface-2 ${STATUS_STYLE[o.s] === 'text-fg-3' ? 'text-fg-2' : STATUS_STYLE[o.s]}` : 'border-line text-fg-3 hover:bg-surface-2 hover:text-fg-2'
              ].join(' ')}
            >
              {o.icon}
              {o.label}
            </button>
          </Hint>
        )
      })}
    </div>
  )
}

/** The replies under a comment: who, when, the commit that addresses it (opens Changes on it), the text. */
function Replies({ review, replies }: { review: Review; replies: ReviewReply[] }) {
  if (!replies.length) return null
  return (
    <div data-replies className="mt-1.5 space-y-1.5 border-l-2 border-line pl-2">
      {replies.map((r, i) => (
        <div key={`${r.at}-${i}`} data-reply={r.by}>
          <div className="flex h-4 items-center gap-1.5 text-[11px] text-fg-3">
            {r.by === 'agent' ? <Bot size={11} className="text-brand" /> : <CornerDownRight size={11} />}
            <span className="font-medium text-fg-2">{r.by === 'agent' ? 'Agent' : 'You'}</span>
            <Hint label={new Date(r.at).toLocaleString()}>
              <span>{ago(new Date(r.at).toISOString())}</span>
            </Hint>
            {r.commit && (
                <button
                  data-reply-commit={r.commit}
                  onClick={() => void openChanges(review.session, { root: review.root || null, range: { kind: 'commit', a: r.commit! } })}
                  className="rounded bg-surface-2 px-1 font-mono text-[10.5px] text-brand transition-colors hover:bg-brand-soft"
                >
                  {r.commit.slice(0, review.vcs === 'hg' ? 12 : 7)}
                </button>
            )}
          </div>
          <div className="chat-md review-md mt-0.5">
            <Markdown remarkPlugins={[remarkGfm]}>{r.text}</Markdown>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * A comment in the diff, under its last line, or opened in the list. `state` says how it sits on the code now
 * (Review fixes); a changed or outdated one shows the lines it was made on.
 */
export function CommentCard({
  review,
  c,
  flash,
  state,
  quote
}: {
  review: Review
  c: ReviewComment
  flash?: number
  state?: Pick<Anchored, 'state' | 'start' | 'end'> | null
  /** Show the lines it was made on whatever its state (the list, where no diff is around it). */
  quote?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [replying, setReplying] = useState(false)
  const foldKey = `${review.session}|${review.id}|${c.n}`
  const [folded, setFoldedState] = useState(() => FOLDED.has(foldKey))
  const setFolded = (on: boolean): void => {
    if (on) FOLDED.add(foldKey)
    else FOLDED.delete(foldKey)
    setFoldedState(on)
  }
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!flash || Date.now() - flash > 10_000) return
    setFolded(false)
    requestAnimationFrame(() => el.current?.scrollIntoView({ block: 'center' }))
    el.current?.animate([{ boxShadow: '0 0 0 2px var(--ring)' }, { boxShadow: '0 0 0 2px transparent' }], { duration: 1400, easing: 'ease-out' })
  }, [flash])
  const put = (f: (c: ReviewComment) => Partial<ReviewComment>): void =>
    saveReview({ ...review, comments: review.comments.map((x) => (x.n === c.n ? { ...x, ...f(x), updated: Date.now() } : x)) })
  if (editing)
    return (
      <CommentEditor
        initial={c.body}
        kind={c.kind}
        label={`R${c.n} · ${where(c)}`}
        onCancel={() => setEditing(false)}
        onSave={(body, kind) => {
          put(() => ({ body, kind }))
          setEditing(false)
        }}
      />
    )
  // Done and resolved are settled; addressed and won't fix wait for the reviewer's outcome.
  const settled = c.status === 'done' || c.status === 'resolved'
  // Once it went out, the answer decides its outcome: the buttons stay in view.
  const answered = c.sent != null || (c.status !== 'open' && c.status !== 'resolved')
  const replies = c.replies ?? []
  return (
    <div
      ref={el}
      data-comment={c.n}
      data-status={c.status}
      data-anchor={state?.state ?? ''}
      className={['review-card group/cm my-1.5 rounded-lg border border-line bg-surface px-2.5 py-2 font-sans shadow-[var(--shadow-card)]', settled ? 'opacity-70' : ''].join(' ')}
    >
      <div className="flex h-5 items-center gap-1.5 text-[11px]">
        <button
          data-comment-fold
          aria-expanded={!folded}
          aria-label={folded ? 'Show the comment' : 'Fold the comment'}
          onClick={() => setFolded(!folded)}
          className="-ml-1 grid size-5 shrink-0 place-items-center rounded text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <ChevronRight size={12} className={['motion-app transition-transform', folded ? '' : 'rotate-90'].join(' ')} />
        </button>
        <RBadge n={c.n} />
        <span className={['font-medium', KIND_STYLE[c.kind].cls].join(' ')}>{KIND_STYLE[c.kind].label}</span>
        {folded && (
          <button onClick={() => setFolded(false)} className="min-w-0 flex-1 truncate text-left text-fg-2">
            {c.body.replace(/\s+/g, ' ')}
          </button>
        )}
        {c.by === 'agent' && (
          <span data-comment-by="agent" className="flex items-center gap-0.5 text-fg-3">
            · <Bot size={11} className="text-brand" /> Agent
          </span>
        )}
        {c.status !== 'open' && <span className={STATUS_STYLE[c.status]}>· {STATUS_LABEL[c.status]}</span>}
        {c.status === 'open' && c.sent && <span className="text-fg-3">· sent</span>}
        {state && state.state !== 'here' && <span className={['min-w-0 truncate', STATE_CLS[state.state]].join(' ')}>· {stateLabel(state, c)}</span>}
        <span className="ml-auto flex items-center opacity-0 transition-opacity group-hover/cm:opacity-100 focus-within:opacity-100">
          <ReaderButton label="Reply" onClick={() => setReplying(true)}>
            <Reply size={11} />
          </ReaderButton>
          <ReaderButton label="Edit" onClick={() => setEditing(true)}>
            <Pencil size={11} />
          </ReaderButton>
          {!answered && (
            <ReaderButton label={settled ? 'Reopen' : 'Resolve'} onClick={() => put((x) => ({ status: isOpen(x.status) ? 'resolved' : 'open' }))}>
              {settled ? <RotateCcw size={11} /> : <Check size={12} />}
            </ReaderButton>
          )}
          <ReaderButton label="Delete" onClick={() => saveReview({ ...review, comments: review.comments.filter((x) => x.n !== c.n) })}>
            <Trash2 size={11} />
          </ReaderButton>
        </span>
      </div>
      <Reveal show={!folded}>
        {(quote || state?.state === 'changed' || state?.state === 'gone') && (
          <>
            {state?.state === 'changed' && <div className="mt-1 text-[11px] text-fg-3">It was made on these lines:</div>}
            {state?.state === 'gone' && !quote && <div className="mt-1 text-[11px] text-fg-3">Its lines are gone from the file. It was made on these:</div>}
            <Quote c={c} />
          </>
        )}
        <div className="chat-md review-md mt-1">
          <Markdown remarkPlugins={[remarkGfm]}>{c.body}</Markdown>
        </div>
        <Replies review={review} replies={replies} />
        {replying && (
          <CommentEditor
            reply
            label={`Reply to R${c.n}`}
            onCancel={() => setReplying(false)}
            onSave={(text) => {
              put((x) => ({ replies: [...(x.replies ?? []), { by: 'user', at: Date.now(), text }] }))
              setReplying(false)
            }}
          />
        )}
        {answered && <Outcomes c={c} put={(status) => put(() => ({ status }))} />}
      </Reveal>
    </div>
  )
}

type Filter = 'open' | 'discuss' | 'answered' | 'done' | 'resolved' | 'all'
const FILTERS: { f: Filter; label: string; has: (s: CommentStatus) => boolean }[] = [
  { f: 'open', label: 'Open', has: isOpen },
  { f: 'discuss', label: 'Discuss', has: (s) => s === 'discuss' },
  // The session's answers: addressed or won't fix, waiting for Done or Discuss further.
  { f: 'answered', label: 'Answered', has: (s) => s === 'addressed' || s === 'wontfix' },
  { f: 'done', label: 'Done', has: (s) => s === 'done' },
  { f: 'resolved', label: 'Resolved', has: (s) => s === 'resolved' },
  { f: 'all', label: 'All', has: () => true }
]

/**
 * Every comment of the review, with a status filter; a click jumps to the comment, or opens it in the list when
 * it is not in the diff shown. "Send review" types the ticked comments into the session as one message, my note
 * after them (main holds it while a prompt waits there); once the review went out, a follow-up: the comments
 * marked Discuss further and the new ones.
 */
export function CommentList({
  review,
  placed,
  anchors,
  root,
  flash,
  onJump,
  onFixes,
  onBack,
  stopped
}: {
  review: Review
  /** The session is not running: a held review waits for it to run again, not for a prompt. */
  stopped: boolean
  /** The comments shown in the diff. */
  placed: Set<number>
  /** Review fixes: where each comment sits on the code now. */
  anchors: ReadonlyMap<number, Anchored & { path: string }> | null
  root: string | null
  flash: { n: number; at: number } | null
  onJump: (c: ReviewComment) => void
  /** Shows the review's fixes; null when there are none or they are shown. */
  onFixes: (() => void) | null
  /** Back from the fixes to the review's own range. */
  onBack: (() => void) | null
}) {
  const [open, setOpen] = useState(true)
  const [filter, setFilter] = useState<Filter>('open')
  const [expanded, setExpanded] = useState<number | null>(null)
  // Ticked for sending. First round: the open comments not sent yet (all open ones once every one went out).
  // Follow-up: the ones marked Discuss further and the new ones. A click flips a tick.
  const [flipped, setFlipped] = useState<Set<number>>(new Set())
  useEffect(() => setFlipped(new Set()), [review.id])
  // An R chip's jump to a comment that is not in the diff opens it here.
  useEffect(() => {
    if (flash && !placed.has(flash.n)) {
      setExpanded(flash.n)
      if (!FILTERS.find((x) => x.f === filter)!.has(review.comments.find((c) => c.n === flash.n)?.status ?? 'open')) setFilter('all')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flash?.at])
  const has = FILTERS.find((x) => x.f === filter)!.has
  const shown = useMemo(() => review.comments.filter((c) => has(c.status)).sort((a, b) => a.n - b.n), [review.comments, has])
  const followUp = review.comments.some((c) => c.sent != null)
  const openOnes = review.comments.filter((c) => isOpen(c.status))
  const fresh = openOnes.some((c) => !c.sent && c.by !== 'agent')
  // The agent's own comments (review_show) are for me to read: ticked only by hand.
  const byDefault = (c: ReviewComment): boolean => c.by !== 'agent' && (followUp ? c.status === 'discuss' || c.sent == null : !fresh || !c.sent)
  const isOn = (c: ReviewComment): boolean => byDefault(c) !== flipped.has(c.n)
  const off = new Set(openOnes.filter((c) => !isOn(c)).map((c) => c.n))
  const ticked = openOnes.filter(isOn)
  const heldHere = useHeld(review.session).find((h) => h.review === review.id) ?? null
  const [sending, setSending] = useState(false)
  /** Where the comments sit now, when known: a comment whose lines moved names its new lines. */
  const placesNow = (): Record<number, Pick<Anchored, 'start' | 'end' | 'state'>> | undefined =>
    anchors?.size ? Object.fromEntries([...anchors].map(([n, a]) => [n, { start: a.start, end: a.end, state: a.state }])) : undefined
  // Send review: one message into the session (main holds it while a prompt waits there). Discuss further was
  // the outcome of the last round; once sent again, the comment waits for an answer.
  const send = (): void => {
    if (!ticked.length || sending || heldHere) return
    setSending(true)
    sendReview(review, ticked.map((c) => c.n), { followUp, now: placesNow(), note: review.note })
      .then(
        (r) => {
          setFlipped(new Set())
          if (r.state === 'sent') toast(followUp ? 'Follow-up sent to the session' : 'Review sent to the session')
        },
        (e: Error) => toast.error('Could not send the review', { description: e.message })
      )
      .finally(() => setSending(false))
  }
  /** The old way: the message waits as a chip in the composer, for text of my own before it goes. */
  const toComposer = (): void => {
    if (!ticked.length) return
    const now = Date.now()
    const ns = ticked.map((c) => `R${c.n}`).join(', ')
    const text = reviewText(review, ticked.map((c) => c.n), { followUp, now: placesNow(), note: review.note }) ?? ''
    addQuote(review.session, text, {
      raw: true,
      label: followUp ? `Follow-up to ${review.id} · ${ns}` : `Review ${review.id} · ${ns}`,
      replace: (q) => !!q.raw && reviewHeader(q.text.split('\n')[0])?.id === review.id
    })
    saveReview({
      ...review,
      note: '',
      comments: review.comments.map((c) => (ticked.some((t) => t.n === c.n) ? { ...c, sent: now, status: 'open' as const } : c))
    })
    setFlipped(new Set())
  }
  const counts = new Map(FILTERS.map((x) => [x.f, review.comments.filter((c) => x.has(c.status)).length]))
  return (
    <div data-comment-list className="flex max-h-[45%] shrink-0 flex-col border-t border-line bg-surface">
      <div className="flex h-9 shrink-0 items-center gap-2 px-2 text-[12px]">
        <button onClick={() => setOpen((o) => !o)} className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1 font-medium text-fg hover:bg-surface-2">
          <ChevronRight size={12} className={['shrink-0 text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
          Comments
          <span data-comment-counts className="truncate font-normal text-fg-3">
            {[
              `${openOnes.length} open`,
              ...(['discuss', 'addressed', 'wontfix', 'done', 'resolved'] as const)
                .map((s) => [s, review.comments.filter((c) => c.status === s).length] as const)
                .filter(([, n]) => n)
                .map(([s, n]) => `${n} ${s === 'discuss' ? 'to discuss' : STATUS_LABEL[s]}`)
            ].join(' · ')}
          </span>
        </button>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {onFixes && (
            <Hint label="What changed since this review: the commits after its head and the uncommitted changes, with each comment where it is now">
              <button
                data-review-fixes
                onClick={onFixes}
                className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <ListChecks size={12} className="text-brand" /> Review fixes
              </button>
            </Hint>
          )}
          {onBack && (
              <button
                data-review-back
                onClick={onBack}
                className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <ArrowLeft size={12} /> Review
              </button>
          )}
          <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button data-comment-menu aria-label="More" className="grid size-7 shrink-0 place-items-center rounded-md text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg">
                  <Ellipsis size={13} />
                </button>
              </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                data-copy-markdown
                onSelect={() => window.larp.copy(reviewMessage(review, shown.length ? shown : review.comments))}
              >
                <Copy /> Copy as Markdown
                <span className="ml-auto pl-3 text-[11px] text-fg-3 tabular-nums">{(shown.length ? shown : review.comments).length}</span>
              </DropdownMenuItem>
              <DropdownMenuItem data-to-composer disabled={!ticked.length || !!heldHere} onSelect={toComposer}>
                <MessageSquareCode /> Put into the composer instead
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* The label stays set (a Hint whose label comes and goes remounts its button); `cut` keeps it shut while comments are ticked. */}
          <Hint label="No open comment is ticked" cut={ticked.length > 0}>
            <button
              data-send-review
              onClick={send}
              aria-disabled={!ticked.length || sending || !!heldHere}
              className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-brand px-2.5 text-[12px] font-medium text-on-brand transition-opacity aria-disabled:opacity-40"
            >
              <Send size={12} /> {heldHere ? 'Waiting' : followUp ? 'Send follow-up' : 'Send review'}
              {!heldHere && ticked.length ? ` (${ticked.length})` : ''}
            </button>
          </Hint>
        </span>
      </div>
      <Reveal show={!!heldHere}>
        <div data-review-held className="flex items-center gap-2 border-t border-line bg-[color-mix(in_oklab,var(--warn)_10%,transparent)] px-3 py-1.5 text-[11.5px] text-fg-2">
          <Hourglass size={12} className="shrink-0 text-[var(--warn-text)]" />
          <span className="min-w-0 flex-1">
            {heldHere?.ns.length === 1 ? 'One comment waits' : `${heldHere?.ns.length ?? 0} comments wait`}{' '}
            {stopped ? 'for the session to run again. They go in once it is resumed.' : 'for the prompt in the session. They go in as soon as it is answered.'}
          </span>
          <button
            data-review-held-cancel
            onClick={() => void cancelSend(review.session, review.id)}
            className="h-6 shrink-0 rounded-md px-2 text-[11.5px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Cancel
          </button>
        </div>
      </Reveal>
      {/* The filter and the list open as one, and the list keeps its own scroll inside the panel's cap. */}
      <Reveal show={open} className="flex min-h-0 flex-col">
        <div className="flex shrink-0 px-2 pb-1.5">
          <span className="flex rounded-md bg-[var(--border)] p-px">
            {FILTERS.map(({ f, label }) => (
              <button
                key={f}
                data-filter={f}
                onClick={() => setFilter(f)}
                className={[
                  'flex h-[22px] items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium transition-colors',
                  f === filter ? 'bg-surface text-fg shadow-[0_1px_2px_rgb(0_0_0/0.15)]' : 'text-fg-3 hover:text-fg-2'
                ].join(' ')}
              >
                {label}
                <span className="font-normal text-fg-3 tabular-nums">{counts.get(f)}</span>
              </button>
            ))}
          </span>
        </div>
        <div className="min-h-0 overflow-y-auto px-1 pb-1">
          {!shown.length && <div className="px-2 py-2 text-[12px] text-fg-3">{filter === 'open' ? 'No open comments.' : 'Nothing here.'}</div>}
          {shown.map((c) => {
            const a = anchors?.get(c.n)
            const inDiff = placed.has(c.n)
            return (
              <div key={c.n}>
                <div
                  data-comment-row={c.n}
                  data-status={c.status}
                  data-anchor={a?.state ?? ''}
                  role="button"
                  onClick={() => (inDiff ? onJump(c) : setExpanded((x) => (x === c.n ? null : c.n)))}
                  className="group/row flex h-8 cursor-default items-center gap-2 rounded-md px-1.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2"
                >
                  {isOpen(c.status) ? (
                    <Hint label={off.has(c.n) ? 'Left out of the next review message' : 'Goes into the next review message'}>
                      <button
                        data-tick={c.n}
                        aria-pressed={!off.has(c.n)}
                        onClick={(e) => {
                          e.stopPropagation()
                          setFlipped((s) => {
                            const n = new Set(s)
                            if (n.has(c.n)) n.delete(c.n)
                            else n.add(c.n)
                            return n
                          })
                        }}
                        className={[
                          'grid size-4 shrink-0 place-items-center rounded border transition-colors',
                          off.has(c.n) ? 'border-line-strong text-transparent' : 'border-brand bg-brand text-on-brand'
                        ].join(' ')}
                      >
                        <Check size={10} strokeWidth={3} />
                      </button>
                    </Hint>
                  ) : c.status === 'done' ? (
                    <CheckCheck size={13} className="shrink-0 text-[var(--ok-text)]" />
                  ) : c.status === 'addressed' ? (
                    <CheckCheck size={13} className="shrink-0 text-[var(--blue)]" />
                  ) : c.status === 'wontfix' ? (
                    <Ban size={12} className="shrink-0 text-[var(--amber)]" />
                  ) : (
                    <MessageSquareCode size={13} className="shrink-0 text-fg-3" />
                  )}
                  <RBadge n={c.n} />
                  <span className={['w-[58px] shrink-0 text-[11px] font-medium', KIND_STYLE[c.kind].cls].join(' ')}>{KIND_STYLE[c.kind].label}</span>
                  <span className="min-w-0 flex-1 truncate">{c.body.replace(/\s+/g, ' ')}</span>
                  {c.status !== 'open' && <span className={['shrink-0 text-[11px]', STATUS_STYLE[c.status]].join(' ')}>{STATUS_LABEL[c.status]}</span>}
                  {a && <span className={['shrink-0 text-[11px]', STATE_CLS[a.state]].join(' ')}>{stateLabel(a, c)}</span>}
                  <span className={['max-w-[35%] shrink-0 truncate font-mono text-[11px]', inDiff ? 'text-fg-3' : 'text-fg-3/60 italic'].join(' ')}>{where(c)}</span>
                </div>
                {expanded === c.n && !inDiff && (
                  <div data-comment-open={c.n} className="px-1.5 pb-1">
                    <CommentCard review={review} c={c} state={a ?? null} quote flash={flash?.n === c.n ? flash.at : undefined} />
                    {a && a.state !== 'gone' && root && (
                      <button
                        onClick={() => openFile(review.session, `${root}/${a.path}`, a.start)}
                        className="mb-1 flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-fg-3 hover:bg-surface-2 hover:text-fg"
                      >
                        <FileSymlink size={11} /> Open {a.path}:{a.start}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <NoteBox review={review} onSend={send} />
      </Reveal>
    </div>
  )
}

/**
 * My note for the whole review: it goes after the comments with the next Send review. Kept with the review, so it
 * survives a tab switch and a restart; Ctrl+Enter sends the review.
 */
function NoteBox({ review, onSend }: { review: Review; onSend: () => void }) {
  const [text, setText] = useState(review.note ?? '')
  const [open, setOpen] = useState(!!review.note)
  const latest = useRef(review)
  latest.current = review
  // The stored note changes under me when it went out with a review, or came back after a cancel.
  useEffect(() => {
    setText(review.note ?? '')
    if (review.note) setOpen(true)
  }, [review.note])
  const timer = useRef<number | undefined>(undefined)
  const store = (t: string): void => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if ((latest.current.note ?? '') !== t) saveReview({ ...latest.current, note: t })
    }, 400)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  if (!open)
    return (
      <button
        data-review-note-open
        onClick={() => setOpen(true)}
        className="mx-2 mb-1.5 flex h-6 shrink-0 items-center gap-1.5 self-start rounded-md px-1.5 text-[11.5px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg-2"
      >
        <NotebookPen size={12} /> Add a note to the review
      </button>
    )
  return (
    <div className="shrink-0 px-2 pb-2">
      <textarea
        data-review-note
        autoFocus={!review.note}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          store(e.target.value)
        }}
        onBlur={() => {
          window.clearTimeout(timer.current)
          if ((latest.current.note ?? '') !== text) saveReview({ ...latest.current, note: text })
          if (!text.trim()) setOpen(false)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            window.clearTimeout(timer.current)
            // The note goes with the send: store it first, so the send takes it.
            saveReview({ ...latest.current, note: text })
            requestAnimationFrame(onSend)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
        rows={2}
        placeholder="A note for the whole review, sent after the comments. Markdown works."
        className="block max-h-[140px] min-h-[44px] w-full resize-y rounded-md border border-line bg-surface-2/50 px-2 py-1.5 text-[12.5px] leading-[1.5] text-fg outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
      />
    </div>
  )
}
