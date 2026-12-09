// Plain text with a little markdown -> Atlassian Document Format (what Jira's v3 API wants for comments).
// Covers what one types in a comment box: paragraphs, line breaks, - / 1. lists, ``` code blocks,
// `code`, **bold**, links and ticket keys (linked to the ticket).

type Node = Record<string, unknown>

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])|(\b[A-Z][A-Z0-9]+-\d+\b)/g

function inline(text: string, site: string): Node[] {
  const out: Node[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) })
    const [all, code, bold, url, key] = m
    if (code) out.push({ type: 'text', text: code.slice(1, -1), marks: [{ type: 'code' }] })
    else if (bold) out.push({ type: 'text', text: bold.slice(2, -2), marks: [{ type: 'strong' }] })
    else if (url) out.push({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
    else if (key)
      out.push({ type: 'text', text: key, marks: [{ type: 'link', attrs: { href: `${site}/browse/${key}` } }] })
    last = m.index + all.length
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out
}

function paragraph(lines: string[], site: string): Node {
  const content: Node[] = []
  lines.forEach((l, i) => {
    if (i) content.push({ type: 'hardBreak' })
    content.push(...inline(l, site))
  })
  return { type: 'paragraph', content }
}

export function toAdf(text: string, site: string): Node {
  const content: Node[] = []
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    if (line.startsWith('```')) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) body.push(lines[i++])
      i++
      content.push({ type: 'codeBlock', content: body.length ? [{ type: 'text', text: body.join('\n') }] : [] })
      continue
    }
    const bullet = /^\s*[-*]\s+/
    const ordered = /^\s*\d+[.)]\s+/
    const list = bullet.test(line) ? bullet : ordered.test(line) ? ordered : null
    if (list) {
      const items: Node[] = []
      while (i < lines.length && list.test(lines[i])) {
        items.push({ type: 'listItem', content: [paragraph([lines[i].replace(list, '')], site)] })
        i++
      }
      content.push({ type: list === bullet ? 'bulletList' : 'orderedList', content: items })
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !bullet.test(lines[i]) &&
      !ordered.test(lines[i])
    )
      para.push(lines[i++])
    content.push(paragraph(para, site))
  }
  return { type: 'doc', version: 1, content }
}
