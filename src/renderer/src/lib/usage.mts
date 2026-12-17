// What the sidebar's usage rows show: per account the limit that is closest to running out, coloured by how
// close it is, and the reset times in words.
import type { AccountUsage, UsageWindow } from '../../../../shared/accounts.mts'

/** From this percentage a bar turns to the warning colour, and from BAD_AT to the danger colour. */
export const WARN_AT = 60
export const BAD_AT = 85

export type Level = 'ok' | 'warn' | 'bad'
export const level = (pct: number): Level => (pct >= BAD_AT ? 'bad' : pct >= WARN_AT ? 'warn' : 'ok')

const resetMs = (w: UsageWindow): number => (w.resetsAt ? Date.parse(w.resetsAt) : Infinity)

/** The limit closest to running out: the highest percentage, on a tie the one that resets first. */
export function tightest(windows: UsageWindow[]): UsageWindow | null {
  let best: UsageWindow | null = null
  for (const w of windows) {
    if (!best || w.pct > best.pct || (w.pct === best.pct && resetMs(w) < resetMs(best))) best = w
  }
  return best
}

/**
 * `loading` before the first answer for the account, `problem` when there are no numbers and a reason why,
 * `empty` when the answer had no limits, `numbers` otherwise.
 */
export function rowState(u: AccountUsage): 'loading' | 'problem' | 'empty' | 'numbers' {
  if (u.windows.length) return 'numbers'
  if (u.problem) return 'problem'
  return u.updatedAt ? 'empty' : 'loading'
}

/** Time to the reset, short: "40 min", "2 h 36 min", or the weekday and clock time when it is a day or more away. */
export function until(iso: string | null, now: number): string {
  if (!iso) return ''
  const m = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000))
  if (m < 60) return `${m} min`
  if (m < 24 * 60) return `${Math.floor(m / 60)} h ${m % 60} min`
  const d = new Date(iso)
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

/** The reset with its clock time: "Resets in 2 h 36 min, at 13:41" or "Resets Sun 14:00". */
export function resetText(iso: string | null, now: number): string {
  if (!iso) return ''
  const d = new Date(iso)
  const clock = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (d.getTime() <= now) return `Reset passed (${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock})`
  if (d.getTime() - now < 24 * 3_600_000) return `Resets in ${until(iso, now)}, at ${clock}`
  return `Resets ${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock}`
}
