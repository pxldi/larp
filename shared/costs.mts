// What the sessions' model calls cost, from the token counts Claude Code writes into each transcript. Claude Code
// writes one record per content block of a reply, each with the whole reply's usage, so counts are taken once per
// message id. Dollars are an estimate at Anthropic's API list prices (platform.claude.com pricing, read 2026-12-11):
// on a subscription nobody pays them, and a model missing here counts tokens only. No node: imports.

export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface Usage extends Tokens {
  /** Of cacheWrite, the part written to the 1-hour cache (it costs 2x input; the 5-minute cache 1.25x). */
  cacheWrite1h: number
}

/** Dollars per million tokens: input, output, cache read. Cache writes are 1.25x (5 min) and 2x (1 h) input. */
type Price = { input: number; output: number; cacheRead: number }

/** Longest prefix wins, so "claude-opus-4-1" is not priced as "claude-opus-4". Dated ids match their base. */
const PRICES: [string, Price][] = [
  ['claude-fable-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-mythos-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-fable-5-1', { input: 10, output: 50, cacheRead: 0.25 }],
  ['claude-mythos-5-1', { input: 10, output: 50, cacheRead: 0.25 }],
  ['claude-fable-5', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-mythos-5', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2 }],
  ['claude-opus-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-8', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-7', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-6', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-1', { input: 15, output: 75, cacheRead: 1.5 }],
  ['claude-opus-4', { input: 15, output: 75, cacheRead: 1.5 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1 }],
  ['claude-sonnet-5', { input: 2, output: 10, cacheRead: 0.2 }],
  ['claude-sonnet-4-6', { input: 3, output: 15, cacheRead: 0.3 }],
  ['claude-sonnet-4-5', { input: 3, output: 15, cacheRead: 0.3 }],
  ['claude-sonnet-4', { input: 3, output: 15, cacheRead: 0.3 }],
  // Haiku 5.5 costs more above 100k tokens of prompt; the lower price is used, so long Haiku calls read low.
  ['claude-haiku-5-5', { input: 0.1, output: 0.5, cacheRead: 0.01 }],
  ['claude-haiku-4-5', { input: 1, output: 5, cacheRead: 0.1 }]
]

export function priceOf(model: string): Price | null {
  let best: [string, Price] | null = null
  for (const p of PRICES) if (model.startsWith(p[0]) && (!best || p[0].length > best[0].length)) best = p
  return best?.[1] ?? null
}

/** Dollars for one call's usage, or null when the model has no price here. */
export function usdOf(model: string, u: Usage): number | null {
  const p = priceOf(model)
  if (!p) return null
  const w5 = Math.max(0, u.cacheWrite - u.cacheWrite1h)
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + w5 * p.input * 1.25 + u.cacheWrite1h * p.input * 2) / 1e6
}

/** One assistant record's usage, with the message id that counts it once; null for anything else. */
export function usageOf(line: string): { msg: string; model: string; at: string; usage: Usage } | null {
  // Most lines are not replies with usage: skip them before parsing.
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return null
  let r: { type?: string; timestamp?: string; message?: { id?: string; model?: string; usage?: Record<string, unknown> } }
  try {
    r = JSON.parse(line)
  } catch {
    return null
  }
  const m = r.message
  const u = m?.usage
  if (r.type !== 'assistant' || !m?.id || !m.model || m.model === '<synthetic>' || !u || !r.timestamp) return null
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const cc = (u.cache_creation ?? {}) as Record<string, unknown>
  return {
    msg: m.id,
    model: m.model,
    at: r.timestamp,
    usage: {
      input: n(u.input_tokens),
      output: n(u.output_tokens),
      cacheRead: n(u.cache_read_input_tokens),
      cacheWrite: n(u.cache_creation_input_tokens),
      cacheWrite1h: n(cc.ephemeral_1h_input_tokens)
    }
  }
}

/** The local day of a timestamp, as YYYY-MM-DD. */
export function dayOf(at: string | number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A sum: tokens of every kind, dollars where the model has a price, and whether some calls had none. */
export interface Tally {
  tokens: number
  usd: number
  /** Calls of a model without a price: their tokens count, their dollars do not. */
  unpriced: number
}
export const zero = (): Tally => ({ tokens: 0, usd: 0, unpriced: 0 })

export function addUsage(t: Tally, model: string, u: Usage): void {
  t.tokens += u.input + u.output + u.cacheRead + u.cacheWrite
  const usd = usdOf(model, u)
  if (usd == null) t.unpriced++
  else t.usd += usd
}

export function addTally(a: Tally, b: Tally): void {
  a.tokens += b.tokens
  a.usd += b.usd
  a.unpriced += b.unpriced
}

/** One project's spend per day, as the costs tool and the manager's tab show it. */
export interface ProjectCost {
  id: string | null
  name: string
  days: Record<string, Tally>
  budget: number | null
}

/** Projects whose spend today passed their budget, not told before today (marks hold `<project>:<day>`). */
export function budgetsPassed(list: readonly ProjectCost[], today: string, told: ReadonlySet<string>): { id: string; name: string; usd: number; budget: number }[] {
  return list.flatMap((p) => {
    const usd = p.days[today]?.usd ?? 0
    return p.id && p.budget && usd > p.budget && !told.has(`${p.id}:${today}`) ? [{ id: p.id, name: p.name, usd, budget: p.budget }] : []
  })
}

export const usd = (n: number): string => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`)
export const tokensText = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
