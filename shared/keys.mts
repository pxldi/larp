// Ticket keys (`PREFIX-123`) and which tracker one belongs to. Shared by main, the renderer and the tests.

export const KEY = /^[A-Z][A-Z0-9]+-\d+$/

export const isTicketKey = (k: string | null | undefined): k is string => !!k && KEY.test(k)

/** "PROJ" for "PROJ-12"; null for anything that is not a key. */
export const keyPrefix = (key: string): string | null => (isTicketKey(key) ? key.slice(0, key.lastIndexOf('-')) : null)

/**
 * The tracker a key belongs to: the first one that owns its prefix. Null when no tracker claims it; callers
 * fall back to the first tracker (a Jira site has projects that are not on my board).
 */
export function routeKey(key: string, trackers: readonly { id: string; prefixes: readonly string[] }[]): string | null {
  const p = keyPrefix(key)
  if (!p) return null
  return trackers.find((t) => t.prefixes.includes(p))?.id ?? null
}

/** Prefixes of all keys in a board (cards, sub-tasks, parents), in order of first appearance. */
export function prefixesIn(issues: readonly { key: string; parent?: { key: string } | null }[]): string[] {
  const out = new Set<string>()
  for (const i of issues)
    for (const k of [i.key, i.parent?.key]) {
      const p = k ? keyPrefix(k) : null
      if (p) out.add(p)
    }
  return [...out]
}

/** A ticket's browser URL from a template with `{key}`. */
export const issueUrl = (template: string, key: string): string => template.replace('{key}', key)

/**
 * The ticket key a link points to, for any of the templates. Only the path counts, so relative links and
 * links to another host of the same tracker kind are recognised too, as before (`/browse/PROJ-12`).
 */
export function keyInHref(href: string | null | undefined, templates: readonly string[]): string | null {
  if (!href) return null
  for (const t of templates) {
    const path = t.replace(/^[a-z]+:\/\/[^/]+/i, '')
    const at = path.indexOf('{key}')
    if (at < 0) continue
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`${esc(path.slice(0, at))}([A-Z][A-Z0-9]+-\\d+)${esc(path.slice(at + 5))}(?:[?#]|$)`)
    const m = href.match(re)
    if (m) return m[1]
  }
  return null
}
