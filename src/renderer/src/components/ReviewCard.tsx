// Code reviews as cards in the chat, both alike: a review message I sent, in my chat bubble (one row per
// comment instead of the raw Markdown), and a review the agent put into the chat with review_show. A click on
// the head opens the side panel on Changes, in review mode, on that review; a click on a row jumps to the comment.
// The sent message is recognised here only, by its header line and the session having that review; the message
// the agent got stays as it was. Text written next to the review stays text around the card.
import { useContext, useMemo } from 'react'
import { Bot, MessageSquareCode, PanelRightOpen } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Hint } from '@/components/ui/tooltip'
import { FileSession } from '@/lib/filelinks'
import { openReview, showReview, useReviews } from '@/lib/reviews'
import type { CallData } from '../../../../shared/chat.mts'
import {
  type CommentKind,
  type CommentStatus,
  isOpen,
  parseReviewMessage,
  reviewShowArgs,
  reviewShown,
  type SentReview,
  shortScope,
  STATUS_LABEL,
  where
} from '../../../../shared/review.mts'
import { QuotedText } from './Quotes'
import { KIND_STYLE, RBadge, STATUS_STYLE } from './side/Review'

/** The review in a sent message, when the session has that review; null for any other message. */
export function useReviewCard(text: string): SentReview | null {
  const session = useContext(FileSession)
  const reviews = useReviews(session)
  const parsed = useMemo(() => (text.includes('ode review rv-') ? parseReviewMessage(text) : null), [text])
  return parsed && reviews.some((r) => r.id === parsed.id) ? parsed : null
}

interface Row {
  n: number
  kind: CommentKind
  /** `src/a.ts:12–14` */
  where: string
  /** The first line of its text. */
  first: string
  /** `new` or `discuss further` in a follow-up. */
  tag?: string | null
  status?: CommentStatus
}

/**
 * The card's head takes the props of the side panel's PanelCard (kind, title, subtitle, detail, note, open,
 * icon, tab), so it can become one when that lands; the comment rows go under it.
 */
interface Head {
  kind: 'review'
  title: string
  subtitle?: string | null
  detail?: string | null
  note?: string | null
  open: () => void
  icon?: LucideIcon
  tab?: string
}

function ReviewFrame({ id, head, rows, by, onRow }: { id: string; head: Head; rows: Row[]; by?: 'agent'; onRow: (n: number) => void }) {
  const Icon = head.icon ?? MessageSquareCode
  return (
    <div data-review-card={id} className="min-w-[280px] overflow-hidden rounded-xl border border-line bg-surface text-[12px] shadow-[var(--shadow-card)]">
      <Hint label={head.detail ?? `Open in ${head.tab ?? 'Changes'}`} delay={400}>
        <button
          data-review-card-head
          onClick={head.open}
          className={[
            'group flex h-8 w-full cursor-default items-center gap-1.5 px-2.5 text-left text-fg-2 transition-colors hover:bg-surface-2/60',
            rows.length || head.note ? 'border-b border-line' : ''
          ].join(' ')}
        >
          <Icon size={13} className="shrink-0 text-brand" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-fg">{head.title}</span> <span className="font-mono text-[11px]">{id}</span>
            {head.subtitle && <span className="text-fg-3"> · {head.subtitle}</span>}
          </span>
          {by === 'agent' && (
            <span data-review-by="agent" className="flex shrink-0 items-center gap-0.5 text-[11px] text-fg-3">
              <Bot size={11} className="text-brand" /> Agent
            </span>
          )}
          <PanelRightOpen size={13} className="shrink-0 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100" />
        </button>
      </Hint>
      {head.note && <div className="border-b border-line px-2.5 py-1.5 text-fg-2">{head.note}</div>}
      {rows.length > 0 && (
        <div className="py-1">
          {rows.map((c) => (
            <button
              key={c.n}
              data-review-card-row={c.n}
              onClick={() => onRow(c.n)}
              className="flex h-7 w-full cursor-default items-center gap-2 px-2.5 text-left transition-colors hover:bg-surface-2"
            >
              <RBadge n={c.n} />
              <span className={['w-[58px] shrink-0 text-[11px] font-medium', KIND_STYLE[c.kind].cls].join(' ')}>{KIND_STYLE[c.kind].label}</span>
              <span className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-fg-3">{c.where}</span>
              <span className="min-w-0 flex-1 truncate text-fg-2">{c.first}</span>
              {c.tag && <span className="shrink-0 text-[11px] text-fg-3">{c.tag}</span>}
              {c.status && c.status !== 'open' && <span className={['shrink-0 text-[11px]', STATUS_STYLE[c.status]].join(' ')}>{STATUS_LABEL[c.status]}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const comments = (n: number): string => (n === 1 ? '1 comment' : `${n} comments`)

export function ReviewCardText({ card, className }: { card: SentReview; className?: string }) {
  const session = useContext(FileSession)
  const reviews = useReviews(session)
  const r = reviews.find((x) => x.id === card.id)
  return (
    <div className="space-y-2">
      {card.before && <QuotedText text={card.before} className={className} />}
      <ReviewFrame
        id={card.id}
        head={{
          kind: 'review',
          title: card.followUp ? 'Follow-up to code review' : 'Code review',
          subtitle: `${shortScope(card.label)} · ${comments(card.comments.length)}`,
          open: () => session && r && showReview(session, r)
        }}
        rows={card.comments}
        onRow={(n) => session && openReview(session, card.id, n)}
      />
      {card.after && <QuotedText text={card.after} className={className} />}
    </div>
  )
}

/** The card of a review_show call; `fallback` (the plain call row) when the tool refused it. */
export function ReviewShowCard({ session, call, fallback }: { session: string; call: CallData; fallback: React.ReactNode }) {
  const reviews = useReviews(session)
  const shown = reviewShown(call)
  const args = reviewShowArgs(call) ?? {}
  if (call.result && !shown) return <>{fallback}</>
  const r = shown ? reviews.find((x) => x.id === shown.review) : undefined
  const title = r?.title ?? shown?.title ?? (typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Code review')
  if (!shown)
    return (
      <ReviewFrame
        id="…"
        head={{ kind: 'review', title, subtitle: typeof args.range === 'string' ? args.range : 'working copy', open: () => {} }}
        rows={[]}
        onRow={() => {}}
      />
    )
  const list = r?.comments ?? []
  const n = r ? list.length : shown.comments
  const open = r ? list.filter((c) => isOpen(c.status)).length : null
  const target = r ?? { id: shown.review, root: shown.root, range: shown.range }
  return (
    <ReviewFrame
      id={shown.review}
      by={r?.by ?? (list.some((c) => c.by === 'agent') ? 'agent' : undefined)}
      head={{
        kind: 'review',
        title,
        subtitle: [shortScope(shown.range.label), comments(n), open ? `${open} open` : null].filter(Boolean).join(' · '),
        detail: `${shown.range.label} · ${shown.root}`,
        open: () => showReview(session, target),
        tab: 'Changes'
      }}
      rows={[...list]
        .sort((a, b) => a.n - b.n)
        .map((c) => ({ n: c.n, kind: c.kind, where: where(c), first: c.body.trim().split('\n')[0], status: c.status }))}
      onRow={(k) => showReview(session, target, k)}
    />
  )
}
