import { useEffect, useState } from 'react'
import { clock } from '../../../../shared/screen.mts'

/** What is left until Claude Code refuses a request nobody answered, in its own format: "1:36" or "about 2 min". */
export function left(at: number, about: boolean, now: number): string {
  const ms = at - now
  if (ms <= 0) return 'now'
  if (!about) return clock(ms)
  return ms >= 60_000 ? `about ${Math.round(ms / 60_000)} min` : `about ${Math.max(1, Math.round(ms / 1000))} s`
}

/** "blocks in 1:36", ticking down here between the screen's own redraws. */
export function Countdown({ at, about, prefix = 'blocks in' }: { at: number; about: boolean; prefix?: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [at])
  const l = left(at, about, now)
  const upper = prefix[0] === prefix[0]?.toUpperCase()
  return <span className="tabular-nums">{l === 'now' ? (upper ? 'Blocking now' : 'blocking now') : `${prefix} ${l}`}</span>
}
