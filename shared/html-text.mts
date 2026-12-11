// Ticket HTML (descriptions and comments as the board shows them) as plain text for a session: line breaks where
// the blocks were, list items as "- ", links with their address. A session reads text, and HTML costs it tokens.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })

export function htmlText(html: string | null | undefined): string {
  if (!html) return ''
  let s = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    // Code blocks keep their lines; their inner tags go below with the rest.
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, body: string) => `\n\`\`\`\n${body.replace(/<[^>]+>/g, '')}\n\`\`\`\n`)
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim()
      const url = decode(href)
      return !text || text === url ? url : `${text} (${url})`
    })
    .replace(/<img\b[^>]*>/gi, (tag: string) => {
      const alt = tag.match(/\salt="([^"]*)"/i)?.[1]
      return `[image${alt ? `: ${decode(alt)}` : ''}]`
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n')
    .replace(/<\/(p|div|h[1-6]|ul|ol|blockquote|table|tr)>/gi, '\n')
    .replace(/<(p|div|ul|ol|blockquote|table|tr)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '')
  s = decode(s)
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
