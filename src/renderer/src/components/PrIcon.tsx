import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { Hint } from '@/components/ui/tooltip'
import type { PullRequest } from '../../../../shared/protocol'

export const PR_LOOK: Record<PullRequest['state'], { Icon: typeof GitPullRequest; color: string; label: string }> = {
  open: { Icon: GitPullRequest, color: 'var(--ok)', label: 'open' },
  draft: { Icon: GitPullRequestDraft, color: 'var(--muted)', label: 'draft' },
  merged: { Icon: GitMerge, color: '#8e6ad8', label: 'merged' },
  closed: { Icon: GitPullRequestClosed, color: 'var(--bad)', label: 'closed' }
}

/** A session's pull request: its state as icon and colour; a click opens it in the browser. */
export function PrIcon({ pr }: { pr: PullRequest }) {
  const look = PR_LOOK[pr.state]
  return (
    <Hint label={`Pull request #${pr.number} · ${look.label}`}>
    <span
      role="link"
      aria-label={`Pull request #${pr.number} · ${look.label}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        window.larp.openExternal(pr.url)
      }}
      data-zen-grey
      className="grid shrink-0 place-items-center rounded-sm transition-opacity hover:opacity-70"
      style={{ color: look.color }}
    >
      <look.Icon size={12} strokeWidth={2.2} />
    </span>
    </Hint>
  )
}
