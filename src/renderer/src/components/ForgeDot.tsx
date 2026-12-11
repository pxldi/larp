// How a pipeline's or job's state looks: the run icon in the Forge panel, and the small dot on a session's tab
// and board card. Blue for running, so it never reads as the session's own green "working" dot.
import { Ban, Check, CircleDashed, CirclePause, Loader, SkipForward, X } from 'lucide-react'
import type { DotStatus, RunStatus } from '../../../../shared/forge.mts'
import { Hint } from '@/components/ui/tooltip'
import { useForgeDot } from '@/lib/forge'
import { usePref } from '@/lib/prefs'

export const RUN_LOOK: Record<RunStatus, { label: string; color: string }> = {
  running: { label: 'running', color: 'var(--blue)' },
  pending: { label: 'pending', color: 'var(--muted)' },
  passed: { label: 'passed', color: 'var(--ok)' },
  failed: { label: 'failed', color: 'var(--bad)' },
  canceled: { label: 'canceled', color: 'var(--muted)' },
  skipped: { label: 'skipped', color: 'var(--muted)' },
  manual: { label: 'waiting for a person', color: 'var(--amber)' }
}

/** A run's state as an icon in a tinted circle. */
export function RunIcon({ status, size = 16 }: { status: RunStatus; size?: number }) {
  const look = RUN_LOOK[status]
  const i = Math.round(size * 0.62)
  const icon =
    status === 'passed' ? (
      <Check size={i} strokeWidth={3} />
    ) : status === 'failed' ? (
      <X size={i} strokeWidth={3} />
    ) : status === 'running' ? (
      <Loader size={i} strokeWidth={2.6} className="motion-app motion-safe:animate-spin [animation-duration:2.4s]" />
    ) : status === 'pending' ? (
      <CircleDashed size={i} strokeWidth={2.4} />
    ) : status === 'canceled' ? (
      <Ban size={i} strokeWidth={2.4} />
    ) : status === 'manual' ? (
      <CirclePause size={i} strokeWidth={2.4} />
    ) : (
      <SkipForward size={i} strokeWidth={2.4} />
    )
  return (
    <span
      role="img"
      aria-label={look.label}
      data-run={status}
      className="grid shrink-0 place-items-center rounded-full"
      style={{ width: size, height: size, color: look.color, background: `color-mix(in srgb, ${look.color} 16%, transparent)` }}
    >
      {icon}
    </span>
  )
}

const DOT_LABEL: Record<DotStatus, string> = { running: 'Pipeline running', failed: 'Pipeline failed', passed: 'Pipeline passed' }

/** The session's pipeline dot, when its branch has a pipeline and Settings → Forge shows dots. */
export function ForgeDot({ session, size = 7 }: { session: string; size?: number }) {
  const on = usePref('forge.dots')
  const d = useForgeDot(session)
  if (!on || !d) return null
  const color = RUN_LOOK[d].color
  return (
    <Hint label={DOT_LABEL[d]}>
      <span data-forge-dot={d} aria-label={DOT_LABEL[d]} role="img" className="relative inline-grid shrink-0 place-items-center" style={{ width: size + 4, height: size + 4 }}>
        {d === 'running' && <span className="motion-app absolute rounded-full opacity-50 motion-safe:animate-ping" style={{ width: size, height: size, background: color }} />}
        <span className="rounded-full" style={{ width: size, height: size, background: color }} />
      </span>
    </Hint>
  )
}
