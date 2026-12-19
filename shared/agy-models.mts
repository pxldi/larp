// agy's models as the composer's menu shows them: `agy models` lists one slug per model and effort
// ("gemini-4-neon-high", "Gemini 4 Neon (High)"), so the menu folds them into models with their efforts.
// Slugs without an effort ("Orchestrator (Neon)") are models of their own.

export interface AgyModel {
  /** The slug for this model at `efforts[i]`, in the same order. */
  slugs: string[]
  efforts: string[]
  name: string
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const SPLIT = /^(.*) \((Low|Medium|High|XHigh|Max)\)$/i

/** The models of `agy models`, efforts low to max, in the order agy lists them. */
export function groupAgyModels(list: { id: string; name: string }[]): AgyModel[] {
  const out: AgyModel[] = []
  const byName = new Map<string, AgyModel>()
  for (const m of list) {
    const s = m.name.match(SPLIT)
    const effort = s?.[2].toLowerCase() ?? null
    // Only a slug that ends in the same effort is a variant; anything else stands alone.
    const name = s && effort && m.id.endsWith(`-${effort}`) ? s[1] : m.name
    let g = byName.get(name)
    if (!g) {
      g = { slugs: [], efforts: [], name }
      byName.set(name, g)
      out.push(g)
    }
    if (name === m.name) {
      if (!g.slugs.length) g.slugs.push(m.id)
      continue
    }
    g.slugs.push(m.id)
    g.efforts.push(effort!)
  }
  for (const g of out) {
    const order = g.efforts.map((e, i) => ({ e, s: g.slugs[i] })).sort((a, b) => EFFORTS.indexOf(a.e) - EFFORTS.indexOf(b.e))
    g.efforts = order.map((x) => x.e)
    g.slugs = order.length ? order.map((x) => x.s) : g.slugs
  }
  return out
}

/** The model a slug ("gemini-4-neon-high") names, and its effort; null when the list does not have it. */
export function currentAgyModel(models: AgyModel[], slug: string | null | undefined): { model: AgyModel; effort: string | null } | null {
  if (!slug) return null
  for (const model of models) {
    const i = model.slugs.indexOf(slug)
    if (i >= 0) return { model, effort: model.efforts[i] ?? null }
  }
  // At an effort the list does not have.
  const base = slug.replace(/-(low|medium|high|xhigh|max)$/, '')
  const model = models.find((m) => m.slugs.some((s, i) => s === base || s === `${base}-${m.efforts[i]}`))
  return model ? { model, effort: null } : null
}

/** The slug for switching to `m`: at the effort running now when it has that one, else high (agy's default), else its highest. */
export function slugFor(m: AgyModel, effort: string | null): string {
  if (!m.efforts.length) return m.slugs[0]
  for (const e of [effort, 'high']) {
    const i = e ? m.efforts.indexOf(e) : -1
    if (i >= 0) return m.slugs[i]
  }
  return m.slugs[m.slugs.length - 1]
}
