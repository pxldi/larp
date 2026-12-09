// A review message I sent, in my chat bubble: a compact card with one row per comment instead of the raw
// Markdown. Recognised here only, by its header line and the session having that review; the message Claude
// got stays as it was. Text written next to the review stays text around the card.
import { useContext, useMemo } from 'react'
import { MessageSquareCode } from 'lucide-react'
import { FileSession } from '@/lib/filelinks'
import { openReview, useReviews } from '@/lib/reviews'
import { parseReviewMessage, type SentReview, shortScope } from '../../../../shared/review.mts'
import { QuotedText } from './Quotes'
import { KIND_STYLE, RBadge } from './side/Review'

/** The review in a sent message, when the session has that review; null for any other message. */
export function useReviewCard(text: string): SentReview | null {
  const session = useContext(FileSession)
  const reviews = useReviews(session)
  const parsed = useMemo(() => (text.includes('ode review rv-') ? parseReviewMessage(text) : null), [text])
  return parsed && reviews.some((r) => r.id === parsed.id) ? parsed : null
}

export function ReviewCardText({ card, className }: { card: SentReview; className?: string }) {
  const session = useContext(FileSession)
  const n = card.comments.length
  return (
    <div className="space-y-2">
      {card.before && <QuotedText text={card.before} className={className} />}
      <div data-review-card={card.id} className="min-w-[280px] overflow-hidden rounded-xl border border-line bg-surface text-[12px] shadow-[var(--shadow-card)]">
        <div className="flex h-8 items-center gap-1.5 border-b border-line px-2.5 text-fg-2">
          <MessageSquareCode size={13} className="shrink-0 text-brand" />
          <span className="min-w-0 truncate">
            <span className="font-medium text-fg">{card.followUp ? 'Follow-up to code review' : 'Code review'}</span> <span className="font-mono text-[11px]">{card.id}</span>
            <span className="text-fg-3">
              {' '}
              · {shortScope(card.label)} · {n === 1 ? '1 comment' : `${n} comments`}
            </span>
          </span>
        </div>
        <div className="py-1">
          {card.comments.map((c) => (
            <button
              key={c.n}
              data-review-card-row={c.n}
              onClick={() => session && openReview(session, card.id, c.n)}
              className="flex h-7 w-full cursor-default items-center gap-2 px-2.5 text-left transition-colors hover:bg-surface-2"
            >
              <RBadge n={c.n} />
              <span className={['w-[58px] shrink-0 text-[11px] font-medium', KIND_STYLE[c.kind].cls].join(' ')}>{KIND_STYLE[c.kind].label}</span>
              <span className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-fg-3">{c.where}</span>
              <span className="min-w-0 flex-1 truncate text-fg-2">{c.first}</span>
              {c.tag && <span className="shrink-0 text-[11px] text-fg-3">{c.tag}</span>}
            </button>
          ))}
        </div>
      </div>
      {card.after && <QuotedText text={card.after} className={className} />}
    </div>
  )
}
