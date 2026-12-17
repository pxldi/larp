// Account choice for a new helper, based on the latest plan usage.
import { type Account, type AccountUsage, type UsageWindow, startDefaults } from './accounts.mts'

/** Numbers older than this do not count for picking (the app was closed, or the fetch keeps failing). */
export const PICK_STALE_MS = 20 * 60_000

/** Whether a limit counts for `model`: plan-wide ones always, a model's own ("Week · Fable") only for that model. */
export function appliesTo(w: Pick<UsageWindow, 'label'>, model: string): boolean {
  const scope = w.label.split(' · ')[1]?.trim().toLowerCase()
  if (!scope) return true
  const m = model.toLowerCase()
  return m.includes(scope) || scope.includes(m)
}

export interface Headroom {
  account: Account
  /** What is left of the nearest limit, in percent; and that limit. */
  left: number
  nearest: UsageWindow
}

/** What is left on `a` for `model` against its nearest limit; null when its numbers are missing, stale or bad. */
export function headroom(a: Account, u: AccountUsage | undefined, model: string, now: number): Headroom | null {
  if (!u || u.problem || !u.updatedAt || now - Date.parse(u.updatedAt) > PICK_STALE_MS) return null
  const ws = u.windows.filter((w) => appliesTo(w, model))
  if (!ws.length) return null
  let nearest = ws[0]
  for (const w of ws) if (w.pct > nearest.pct) nearest = w
  return { account: a, left: Math.max(0, 100 - nearest.pct), nearest }
}

export interface BestAccount {
  id: string
  /** One short line for the lead and the New session menu: which one and why. */
  why: string
}

const pct = (p: number): string => `${Math.round(p)}%`

/**
 * The Claude Code account with the most headroom against its nearest limit, among those with fresh numbers and
 * room left for the model each would start with (`model`, else the account's default). A tie goes to `prefer`
 * (the lead's account), then to config order. Null with fewer than two accounts or no numbers to compare.
 */
export function bestAccount(
  cfg: { model: string; effort: string; accounts: Account[] },
  usage: readonly AccountUsage[],
  opts: { model?: string | null; prefer?: string | null; now: number }
): BestAccount | null {
  const claude = cfg.accounts.filter((a) => a.provider === 'claude')
  if (claude.length < 2) return null
  const rooms = claude
    .map((a) => headroom(a, usage.find((u) => u.account.id === a.id), opts.model || startDefaults(cfg, a.id).model, opts.now))
    .filter((h): h is Headroom => !!h && h.left > 0)
  if (!rooms.length) return null
  const rank = (h: Headroom): number => (h.account.id === opts.prefer ? -1 : claude.indexOf(h.account))
  const sorted = [...rooms].sort((a, b) => Math.round(b.left) - Math.round(a.left) || rank(a) - rank(b))
  const best = sorted[0]
  const others = sorted.slice(1, 3).map((h) => `${h.account.name} ${h.nearest.label} ${pct(h.nearest.pct)}`)
  const left = claude.length - rooms.length
  const why = [
    `most headroom (${best.nearest.label} ${pct(best.nearest.pct)} used`,
    others.length ? `; ${others.join(', ')}` : '',
    left ? `; ${left} without fresh numbers` : '',
    ')'
  ].join('')
  return { id: best.account.id, why }
}
