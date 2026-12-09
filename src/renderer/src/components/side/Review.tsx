// The review parts of the Changes tab: the comment editor under the lines it is about, a comment as it shows in
// the diff, and the list of all comments with "Send review".
import { Check, ChevronRight, MessageSquareCode, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { KINDS, type CommentKind, type Review, type ReviewComment, reviewMessage, where } from '../../../../../shared/review.mts'
import { Hint } from '@/components/ui/tooltip'
import { addQuote } from '@/lib/quotes'
import { saveReview } from '@/lib/reviews'
import { ReaderButton } from './Reader'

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
  onCancel
}: {
  initial?: string
  kind?: CommentKind
  /** Where it goes: `src/a.ts:12–14`. */
  label: string
  onSave: (body: string, kind: CommentKind) => void
  onCancel: () => void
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
  return (
    <div data-comment-editor className="review-card my-1.5 rounded-lg border border-[var(--ring)] bg-surface p-2 font-sans shadow-[var(--shadow-card)]">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-fg-3">
        <span className="min-w-0 flex-1 truncate font-mono">{label}</span>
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
      </div>
      <textarea
        ref={box}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            save()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          }
        }}
        rows={3}
        placeholder="What should change here? Markdown works."
        className="block max-h-[240px] min-h-[64px] w-full resize-y rounded-md border border-line bg-surface-2/50 px-2 py-1.5 text-[12.5px] leading-[1.5] whitespace-pre-wrap text-fg outline-none placeholder:text-fg-3 focus:border-[var(--ring)]"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <span className="mr-auto text-[11px] text-fg-3">Ctrl+Enter</span>
        <button onClick={onCancel} className="h-7 rounded-md px-2.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">
          Cancel
        </button>
        <button
          data-comment-save
          disabled={!body.trim()}
          onClick={save}
          className="h-7 rounded-md bg-brand px-2.5 text-[12px] font-medium text-white transition-opacity disabled:opacity-40"
        >
          {initial ? 'Save' : 'Comment'}
        </button>
      </div>
    </div>
  )
}

/** A comment in the diff, under its last line. */
export function CommentCard({ review, c, flash }: { review: Review; c: ReviewComment; flash?: number }) {
  const [editing, setEditing] = useState(false)
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!flash || Date.now() - flash > 10_000) return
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
  const resolved = c.status === 'resolved'
  return (
    <div
      ref={el}
      data-comment={c.n}
      className={['review-card group/cm my-1.5 rounded-lg border border-line bg-surface px-2.5 py-2 font-sans shadow-[var(--shadow-card)]', resolved ? 'opacity-60' : ''].join(' ')}
    >
      <div className="flex h-5 items-center gap-1.5 text-[11px]">
        <RBadge n={c.n} />
        <span className={['font-medium', KIND_STYLE[c.kind].cls].join(' ')}>{KIND_STYLE[c.kind].label}</span>
        {resolved && <span className="text-fg-3">· resolved</span>}
        {c.sent && !resolved && <span className="text-fg-3">· sent</span>}
        <span className="ml-auto flex items-center opacity-0 transition-opacity group-hover/cm:opacity-100 focus-within:opacity-100">
          <ReaderButton label="Edit" onClick={() => setEditing(true)}>
            <Pencil size={11} />
          </ReaderButton>
          <ReaderButton label={resolved ? 'Reopen' : 'Resolve'} onClick={() => put((x) => ({ status: x.status === 'resolved' ? 'open' : 'resolved' }))}>
            {resolved ? <RotateCcw size={11} /> : <Check size={12} />}
          </ReaderButton>
          <ReaderButton label="Delete" onClick={() => saveReview({ ...review, comments: review.comments.filter((x) => x.n !== c.n) })}>
            <Trash2 size={11} />
          </ReaderButton>
        </span>
      </div>
      <div className="chat-md review-md mt-1">
        <Markdown remarkPlugins={[remarkGfm]}>{c.body}</Markdown>
      </div>
    </div>
  )
}

type Filter = 'open' | 'resolved' | 'all'

/**
 * Every comment of the review, with a status filter; a click jumps to the comment. "Send review" puts the
 * ticked open comments into the composer as one message.
 */
export function CommentList({ review, placed, onJump }: { review: Review; placed: Set<number>; onJump: (c: ReviewComment) => void }) {
  const [open, setOpen] = useState(true)
  const [filter, setFilter] = useState<Filter>('open')
  // Ticked for sending: the open comments not sent yet (all open ones once every one went out), unless flipped.
  const [flipped, setFlipped] = useState<Set<number>>(new Set())
  useEffect(() => setFlipped(new Set()), [review.id])
  const shown = useMemo(
    () => review.comments.filter((c) => filter === 'all' || c.status === filter).sort((a, b) => a.n - b.n),
    [review.comments, filter]
  )
  const openOnes = review.comments.filter((c) => c.status === 'open')
  const fresh = openOnes.some((c) => !c.sent)
  const isOn = (c: ReviewComment): boolean => (!fresh || !c.sent) !== flipped.has(c.n)
  const off = new Set(openOnes.filter((c) => !isOn(c)).map((c) => c.n))
  const ticked = openOnes.filter(isOn)
  const send = (): void => {
    if (!ticked.length) return
    const now = Date.now()
    addQuote(review.session, reviewMessage(review, ticked), {
      raw: true,
      label: `Review ${review.id} · ${ticked.map((c) => `R${c.n}`).join(', ')}`,
      replace: (q) => !!q.raw && q.text.startsWith(`Code review ${review.id} `)
    })
    saveReview({ ...review, comments: review.comments.map((c) => (ticked.some((t) => t.n === c.n) ? { ...c, sent: now } : c)) })
    setFlipped(new Set())
  }
  return (
    <div data-comment-list className="flex max-h-[45%] shrink-0 flex-col border-t border-line bg-surface">
      <div className="flex h-9 shrink-0 items-center gap-2 px-2 text-[12px]">
        <button onClick={() => setOpen((o) => !o)} className="flex h-7 items-center gap-1.5 rounded-md px-1 font-medium text-fg hover:bg-surface-2">
          <ChevronRight size={12} className={['text-fg-3 transition-transform', open ? 'rotate-90' : ''].join(' ')} />
          Comments
          <span className="font-normal text-fg-3">
            {openOnes.length} open{review.comments.length > openOnes.length ? ` · ${review.comments.length - openOnes.length} resolved` : ''}
          </span>
        </button>
        {open && (
          <span className="flex rounded-md bg-[var(--border)] p-px">
            {(['open', 'resolved', 'all'] as Filter[]).map((f) => (
              <button
                key={f}
                data-filter={f}
                onClick={() => setFilter(f)}
                className={[
                  'h-[22px] rounded-[5px] px-2 text-[11px] font-medium capitalize transition-colors',
                  f === filter ? 'bg-surface text-fg shadow-[0_1px_2px_rgb(0_0_0/0.15)]' : 'text-fg-3 hover:text-fg-2'
                ].join(' ')}
              >
                {f}
              </button>
            ))}
          </span>
        )}
        <Hint label={ticked.length ? 'Put the ticked comments into the chat’s composer as one message' : 'No open comment is ticked'}>
          <button
            data-send-review
            onClick={send}
            aria-disabled={!ticked.length}
            className="ml-auto flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-brand px-2.5 text-[12px] font-medium text-white transition-opacity aria-disabled:opacity-40"
          >
            <Send size={12} /> Send review{ticked.length ? ` (${ticked.length})` : ''}
          </button>
        </Hint>
      </div>
      {open && (
        <div className="min-h-0 overflow-y-auto px-1 pb-1">
          {!shown.length && <div className="px-2 py-2 text-[12px] text-fg-3">{filter === 'open' ? 'No open comments.' : 'Nothing here.'}</div>}
          {shown.map((c) => (
            <div
              key={c.n}
              data-comment-row={c.n}
              role="button"
              onClick={() => onJump(c)}
              className="group/row flex h-8 cursor-default items-center gap-2 rounded-md px-1.5 text-[12px] text-fg-2 transition-colors hover:bg-surface-2"
            >
              {c.status === 'open' ? (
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
                      off.has(c.n) ? 'border-line-strong text-transparent' : 'border-brand bg-brand text-white'
                    ].join(' ')}
                  >
                    <Check size={10} strokeWidth={3} />
                  </button>
                </Hint>
              ) : (
                <MessageSquareCode size={13} className="shrink-0 text-fg-3" />
              )}
              <RBadge n={c.n} />
              <span className={['w-[58px] shrink-0 text-[11px] font-medium', KIND_STYLE[c.kind].cls].join(' ')}>{KIND_STYLE[c.kind].label}</span>
              <span className="min-w-0 flex-1 truncate">{c.body.replace(/\s+/g, ' ')}</span>
              <span className={['max-w-[45%] shrink-0 truncate font-mono text-[11px]', placed.has(c.n) ? 'text-fg-3' : 'text-fg-3/60 italic'].join(' ')}>
                {where(c)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
