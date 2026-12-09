// Code reviews as cards in the chat, both alike: a review message I sent, in my chat bubble (one row per
// comment instead of the raw Markdown), and a review the agent put into the chat with review_show. The head is
// the side panel's PanelCard: a click opens Changes in review mode on that review; a click on a row jumps to
// the comment. The sent message is recognised here only, by its header line and the session having that
// review; the message the agent got stays as it was. Text written next to the review stays text around the card.
import { useContext, useMemo } from 'react'
import { MessageSquareCode } from 'lucide-react'
import { FileSession } from '@/lib/filelinks'
import { openReview, useReviews } from '@/lib/reviews'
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
import { PanelCard, type PanelCardProps } from './PanelCard'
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

type Head = Omit<PanelCardProps, 'kind' | 'icon' | 'tab' | 'mono'>

function ReviewFrame({ id, head, rows, by, onRow }: { id: string; head: Head; rows: Row[]; by?: 'agent'; onRow: (n: number) => void }) {
  return (
    <div data-review-card={id} data-review-by={by} className="w-full min-w-[280px] max-w-[560px] text-[12px]">
      <PanelCard kind="review" icon={MessageSquareCode} tab="Changes" mono={false} {...head} />
      {rows.length > 0 && (
        // Indented under the head's icon, so the rows read as the card's own.
        <div className="mt-1 ml-[25px] border-l border-line pl-1.5">
          {rows.map((c) => (
            <button
              key={c.n}
              data-review-card-row={c.n}
              onClick={() => onRow(c.n)}
              className="flex h-7 w-full cursor-default items-center gap-2 rounded-md px-2 text-left transition-colors hover:bg-surface-2"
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
  return (
    <div className="space-y-2">
      {card.before && <QuotedText text={card.before} className={className} />}
      <ReviewFrame
        id={card.id}
        head={{
          title: card.followUp ? 'Follow-up to code review' : 'Code review',
          subtitle: `${card.id} · ${shortScope(card.label)} · ${comments(card.comments.length)}`,
          detail: card.label,
          open: () => session && openReview(session, card.id)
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
        head={{ title, subtitle: typeof args.range === 'string' ? args.range : 'working copy', open: () => {} }}
        rows={[]}
        onRow={() => {}}
      />
    )
  const list = r?.comments ?? []
  const n = r ? list.length : shown.comments
  const open = r ? list.filter((c) => isOpen(c.status)).length : null
  const known = { id: shown.review, root: shown.root, range: shown.range }
  const by = r?.by ?? (list.some((c) => c.by === 'agent') ? 'agent' : undefined)
  return (
    <ReviewFrame
      id={shown.review}
      by={by}
      head={{
        title,
        subtitle: [shown.review, shortScope(shown.range.label), comments(n), open ? `${open} open` : null].filter(Boolean).join(' · '),
        detail: `${shown.range.label} · ${shown.root}`,
        note: by === 'agent' ? 'Comments from the agent' : null,
        open: () => openReview(session, shown.review, undefined, known)
      }}
      rows={[...list]
        .sort((a, b) => a.n - b.n)
        .map((c) => ({ n: c.n, kind: c.kind, where: where(c), first: c.body.trim().split('\n')[0], status: c.status }))}
      onRow={(k) => openReview(session, shown.review, k, known)}
    />
  )
}
