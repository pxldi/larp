// An R number in Claude's answer that names a comment of the session's review: a chip that opens Changes on
// that review and scrolls to the comment.
import { Hint } from '@/components/ui/tooltip'
import { openReview, useReviews } from '@/lib/reviews'
import { STATUS_LABEL, where } from '../../../../shared/review.mts'

export function ReviewChip({ session, review, n, children }: { session: string; review: string; n: number; children?: React.ReactNode }) {
  const c = useReviews(session)
    .find((r) => r.id === review)
    ?.comments.find((x) => x.n === n)
  const body = c ? c.body.replace(/\s+/g, ' ') : ''
  return (
    <Hint
      label={
        c ? (
          <span className="block max-w-72">
            <span className="font-mono opacity-80">{where(c)}</span> · {c.kind}
            {c.status !== 'open' ? ` · ${STATUS_LABEL[c.status]}` : ''}
            <span className="mt-0.5 block">{body.length > 160 ? `${body.slice(0, 160)} …` : body}</span>
          </span>
        ) : null
      }
    >
      <a
        href="#"
        data-review-chip={`${review}#R${n}`}
        className="review-chip"
        onClick={(e) => {
          e.preventDefault()
          openReview(session, review, n)
        }}
      >
        {children}
      </a>
    </Hint>
  )
}
