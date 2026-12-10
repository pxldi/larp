import { LABEL } from '@/lib/session'
import { DOT, type Group } from '@/lib/status.mts'
import { usePref } from '@/lib/prefs'
import { ZEN_DOT } from '@/lib/zen.mts'

/**
 * A session's state seen from outside: green and breathing while it works, yellow when it is my turn (with a
 * ring pinging out when it waits on a question or a permission), a green breathing ring while its helpers or
 * background agents work on after its turn, a dashed ring when stopped.
 */
export function StatusIcon({ group, size = 14 }: { group: Group; size?: number }) {
  const zen = usePref('zen')
  const d = (zen ? ZEN_DOT : DOT)[group]
  if (d.hollow)
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 14 14"
        className={['shrink-0', d.motion === 'breathe' ? 'status-breathe' : ''].join(' ')}
        role="img"
        aria-label={LABEL[group]}
        data-status={group}
      >
        <circle cx="7" cy="7" r={d.dashed ? 5 : 4.25} fill="none" stroke={d.colour} strokeWidth={d.dashed ? 1.5 : 1.8} strokeDasharray={d.dashed ? '2.2 1.9' : undefined} />
      </svg>
    )
  return (
    <span role="img" aria-label={LABEL[group]} data-status={group} className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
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
