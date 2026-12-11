// When each plan limit runs out at the current pace, from the usage samples the app already fetches (no extra
// polling), and which account has the most room left for a new helper. Pure: main keeps the samples and adds a
// forecast to every window, the daemon picks accounts and warns the manager from what main sends it, and the
// renderer only shows the result. No node: imports, the renderer loads it too.
import { type Account, type AccountUsage, type UsageWindow, startDefaults } from './accounts.mts'

/** One reading of one limit: when it was fetched, how full it was, and the reset it reported. */
export interface UsageSample {
  at: number
  pct: number
  resetsAt: string | null
}

/**
 * `sparse`: too few readings, or none recent, to say. `safe`: at this pace the limit resets before it is hit.
 * `out`: at this pace it runs out at `at`, before its reset. `full`: it is used up already.
 */
export type Forecast = { k: 'sparse' } | { k: 'safe' } | { k: 'out'; at: string } | { k: 'full' }

/**
 * How far back the pace is read and the least time the readings must span. The percentages are cumulative, so a
 * gap (app closed) does not distort the pace; but some plans report whole percents, so a short span would turn
 * one step into a steep rate. Week limits read a whole day back, so a night without work counts in the pace.
 */
export function paceWindow(label: string): { lookbackMs: number; minSpanMs: number } {
  const MIN = 60_000
  if (label.startsWith('5h')) return { lookbackMs: 60 * MIN, minSpanMs: 15 * MIN }
  if (label.startsWith('Day')) return { lookbackMs: 6 * 60 * MIN, minSpanMs: 60 * MIN }
  if (label.startsWith('Week')) return { lookbackMs: 24 * 60 * MIN, minSpanMs: 2 * 60 * MIN }
  return { lookbackMs: 48 * 60 * MIN, minSpanMs: 4 * 60 * MIN }
}

/** The least number of readings a forecast needs. */
export const MIN_SAMPLES = 3
/** A last reading older than this (offline, signed out) gives no forecast. Three polls are 15 min. */
export const STALE_MS = 20 * 60_000
/** How long readings are kept: the longest look-back with room to spare. */
export const KEEP_MS = 50 * 3_600_000
const KEEP_MAX = 700
/** Reset times this close count as the same period (the endpoint may round them differently). */
const SAME_RESET_MS = 10 * 60_000

const resetAt = (iso: string | null): number | null => (iso ? Date.parse(iso) : null)

/** Whether `b` still belongs to the period of `a`: the same reset, and the percentage did not drop. */
function samePeriod(a: UsageSample, b: UsageSample): boolean {
  const ra = resetAt(a.resetsAt)
  const rb = resetAt(b.resetsAt)
  if ((ra == null) !== (rb == null)) return false
  if (ra != null && rb != null && Math.abs(ra - rb) > SAME_RESET_MS) return false
  return b.pct >= a.pct - 1
}

/**
 * The readings of one limit with a new one added: a repeat (same time or older) is ignored, a new period (the
 * reset moved, or the percentage fell) starts the list again, and readings past KEEP_MS go.
 */
export function addSample(series: readonly UsageSample[], s: UsageSample): UsageSample[] {
  const last = series[series.length - 1]
  if (last && s.at <= last.at) return [...series]
  if (last && !samePeriod(last, s)) return [s]
  const out = [...series, s].filter((x) => x.at >= s.at - KEEP_MS)
  return out.length > KEEP_MAX ? out.slice(out.length - KEEP_MAX) : out
}

/** The forecast for one limit from its readings, as of `now`. */
export function forecast(series: readonly UsageSample[], w: Pick<UsageWindow, 'label' | 'pct' | 'resetsAt'>, now: number): Forecast {
  if (w.pct >= 100) return { k: 'full' }
  const last = series[series.length - 1]
  if (!last || now - last.at > STALE_MS) return { k: 'sparse' }
  const { lookbackMs, minSpanMs } = paceWindow(w.label)
  // Only this period's readings: walk back from the newest until the period changes or the look-back ends.
  const recent: UsageSample[] = [last]
  for (let i = series.length - 2; i >= 0; i--) {
    const s = series[i]
    if (s.at < last.at - lookbackMs || !samePeriod(s, recent[0])) break
    recent.unshift(s)
  }
  const first = recent[0]
  if (recent.length < MIN_SAMPLES || last.at - first.at < minSpanMs) return { k: 'sparse' }
  // Percent per ms from the oldest to the newest reading: robust to gaps, as the percentage is cumulative.
  const rate = (last.pct - first.pct) / (last.at - first.at)
  if (rate <= 0) return { k: 'safe' }
  const outAt = last.at + (100 - last.pct) / rate
  const reset = resetAt(w.resetsAt)
  if (reset != null && outAt >= reset) return { k: 'safe' }
  return { k: 'out', at: new Date(Math.round(outAt)).toISOString() }
}

/** The key main files one limit's readings under. */
export const seriesKey = (account: string, label: string): string => `${account}\t${label}`

/** Each limit of `u` with its forecast from `series`. */
export function withForecasts(u: AccountUsage, series: (key: string) => readonly UsageSample[] | undefined, now: number): AccountUsage {
  if (!u.windows.length) return u
  return { ...u, windows: u.windows.map((w) => ({ ...w, forecast: forecast(series(seriesKey(u.account.id, w.label)) ?? [], w, now) })) }
}

// ---- Words

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
/** "16:40" today, else "Sat 09:10". */
export function whenText(iso: string, now: number): string {
  const t = Date.parse(iso)
  const day = (ms: number): string => new Date(ms).toDateString()
  return day(t) === day(now) ? clock(t) : `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short' })} ${clock(t)}`
}

/** The forecast as the popover says it under a limit; null when there is none to say. */
export function forecastText(f: Forecast | undefined, now: number): string | null {
  if (!f) return null
  switch (f.k) {
    case 'sparse':
      return 'Not enough data for a forecast yet'
    case 'safe':
      return 'At this pace it resets before you hit it'
    case 'out':
      return `At this pace it runs out at ${whenText(f.at, now)}`
    case 'full':
      return null
  }
}

/** The limit of an account that runs out first at this pace, before its reset; null when none does. */
export function runsOut(u: Pick<AccountUsage, 'windows'>): (UsageWindow & { forecast: { k: 'out'; at: string } }) | null {
  let best: (UsageWindow & { forecast: { k: 'out'; at: string } }) | null = null
  for (const w of u.windows) {
    const f = w.forecast
    if (f?.k !== 'out') continue
    if (!best || Date.parse(f.at) < Date.parse(best.forecast.at)) best = w as UsageWindow & { forecast: { k: 'out'; at: string } }
  }
  return best
}

/** The row's mark in words: "5h limit at 16:40". */
export const runsOutText = (w: UsageWindow & { forecast: { k: 'out'; at: string } }, now: number): string => `${w.label} limit at ${whenText(w.forecast.at, now)}`

// ---- Which account a new helper runs on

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

// ---- A warning for the manager

/** How soon a limit must run out for the manager to hear of it. */
export const ALERT_WITHIN_MS = 30 * 60_000

export interface PlanAlert {
  /** Once per account and limit (`account|label`) and period (`resetsAt`, within a few minutes). */
  key: string
  account: { id: string; name: string }
  label: string
  /** When it runs out (or ran out: `full`). */
  at: string | null
  pct: number
  resetsAt: string | null
}

/** Whether the period with `reset` was told already: `told` keeps the reset each account and limit was told for. */
export function toldFor(told: ReadonlyMap<string, string | null>, key: string, reset: string | null): boolean {
  if (!told.has(key)) return false
  const was = resetAt(told.get(key) ?? null)
  const now = resetAt(reset)
  return was == null || now == null ? was === now : Math.abs(was - now) <= SAME_RESET_MS
}

/**
 * The limits that run out within ALERT_WITHIN_MS at this pace, or are used up, and were not told for this period.
 * Claude Code accounts only: agy's meter is one login that no session's `account` names.
 */
export function planAlerts(list: readonly AccountUsage[], now: number, told: ReadonlyMap<string, string | null>): PlanAlert[] {
  const out: PlanAlert[] = []
  for (const u of list) {
    if (u.problem || u.account.provider !== 'claude') continue
    for (const w of u.windows) {
      const f = w.forecast
      const soon = f?.k === 'out' && Date.parse(f.at) - now <= ALERT_WITHIN_MS
      if (!soon && f?.k !== 'full') continue
      const key = `${u.account.id}|${w.label}`
      if (toldFor(told, key, w.resetsAt)) continue
      out.push({ key, account: { id: u.account.id, name: u.account.name }, label: w.label, at: f?.k === 'out' ? f.at : null, pct: w.pct, resetsAt: w.resetsAt })
    }
  }
  return out
}

/** One line per alert, for the manager's message; `on` lists the running sessions on that account (quoted). */
export function planAlertLine(a: PlanAlert, now: number, on: string[]): string {
  const reset = a.resetsAt ? `, resets ${whenText(a.resetsAt, now)}` : ''
  const what = a.at ? `runs out at ${whenText(a.at, now)} at this pace (${pct(a.pct)} used${reset})` : `is used up${reset}`
  const who = on.length ? ` Sessions on it: ${on.join(', ')}.` : ' No session runs on it.'
  return `- Account "${a.account.name}": its ${a.label} limit ${what}.${who}`
}
