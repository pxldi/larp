import { LABEL } from '@/lib/session'
import { DOT, type Group } from '@/lib/status.mts'
import { usePref } from '@/lib/prefs'
import { ZEN_DOT } from '@/lib/zen.mts'

/**
 * A session's state seen from outside: green and breathing while it works, yellow when it is my turn (with a
 * ring pinging out when it waits on a question or a permission), a green breathing ring while its helpers or
 * background agents work on after its turn, a dashed ring when stopped.
 *
 * The filled dot, the ring and the dashed ring are always there and only the one in use shows, so a change of
 * state cross-fades (styles.css, .status-icon) instead of swapping elements in one frame.
 */
export function StatusIcon({ group, size = 14 }: { group: Group; size?: number }) {
  const zen = usePref('zen')
  const d = (zen ? ZEN_DOT : DOT)[group]
  const breathe = d.motion === 'breathe' ? 'status-breathe' : ''
  return (
    <span
      role="img"
      aria-label={LABEL[group]}
      data-status={group}
      data-still={zen ? '' : undefined}
      className="status-icon relative inline-flex shrink-0"
      style={{ width: size, height: size }}
    >
      {d.motion === 'ping' && (
        <span className="motion-app absolute inset-[12%] rounded-full opacity-60 motion-safe:animate-ping" style={{ background: d.colour }} />
      )}
      <span
        className={['absolute inset-[20%] rounded-full', d.hollow ? '' : breathe].join(' ')}
        style={{ background: d.colour, opacity: d.hollow ? 0 : 1 }}
      />
      <svg viewBox="0 0 14 14" aria-hidden className={['absolute inset-0 size-full', d.hollow ? breathe : ''].join(' ')} style={{ opacity: d.hollow ? 1 : 0 }}>
        <circle cx="7" cy="7" r={4.25} fill="none" strokeWidth={1.8} style={{ stroke: d.colour, opacity: d.dashed ? 0 : 1 }} />
        <circle cx="7" cy="7" r={5} fill="none" strokeWidth={1.5} strokeDasharray="2.2 1.9" style={{ stroke: d.colour, opacity: d.dashed ? 1 : 0 }} />
      </svg>
    </span>
  )
}
