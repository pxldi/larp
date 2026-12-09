import { LABEL } from '@/lib/session'
import { DOT, type Group } from '@/lib/status.mts'

/**
 * A session's state seen from outside: green and breathing while it works, yellow when it is my turn (with a
 * ring pinging out when it waits on a question or a permission), a hollow ring when stopped.
 */
export function StatusIcon({ group, size = 14 }: { group: Group; size?: number }) {
  const d = DOT[group]
  if (d.hollow)
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" className="shrink-0" role="img" aria-label={LABEL[group]}>
        <circle cx="7" cy="7" r="5" fill="none" stroke={d.colour} strokeWidth="1.5" strokeDasharray="2.2 1.9" />
      </svg>
    )
  return (
    <span role="img" aria-label={LABEL[group]} className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {d.motion === 'ping' && (
        <span className="absolute inset-[12%] rounded-full opacity-60 motion-safe:animate-ping" style={{ background: d.colour }} />
      )}
      <span
        className={['absolute inset-[20%] rounded-full', d.motion === 'breathe' ? 'status-breathe' : ''].join(' ')}
        style={{ background: d.colour }}
      />
    </span>
  )
}
