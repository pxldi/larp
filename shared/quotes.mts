// Quotes from the chat go out as Markdown blockquotes in front of the typed text, so the CLI gets them as
// quoted context. The chat turns those blockquotes back into quote blocks when it shows the sent message.

const lf = (text: string): string => text.replace(/\r\n?/g, '\n')

/** One quote as a blockquote: `> ` before every line, a bare `>` for an empty one. */
export function quoteBlock(text: string): string {
  const body = lf(text).replace(/^\s*\n/, '').trimEnd()
  if (!body.trim()) return ''
  return body
    .split('\n')
    .map((l) => (l.trim() ? `> ${l.trimEnd()}` : '>'))
    .join('\n')
}

/**
 * The message as sent: each quote as a blockquote, a blank line between them, then the typed text. A `raw`
 * quote (a review from the Changes tab) goes out as it is: it holds code fences that `>` would break.
 */
export function withQuotes(quotes: (string | { text: string; raw?: boolean })[], typed: string): string {
  const block = (q: string | { text: string; raw?: boolean }): string => (typeof q === 'string' ? quoteBlock(q) : q.raw ? lf(q.text).trim() : quoteBlock(q.text))
  return [...quotes.map(block), lf(typed).trim()].filter(Boolean).join('\n\n')
}

/** A quote in one line, for its chip. */
export function quoteLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export interface Part {
  quote: boolean
  text: string
}

/**
 * A message split into its blockquotes and the text around them. A blank line ends a quote, so two quotes
 * sent one after the other stay two. Lines in a code fence are never quotes.
 */
export function splitQuotes(text: string): Part[] {
  const out: { quote: boolean; lines: string[] }[] = []
  let fence = false
  for (const line of lf(text).split('\n')) {
    const last = out[out.length - 1]
    if (!fence && /^ {0,3}>/.test(line)) {
      const body = line.replace(/^ {0,3}> ?/, '')
      if (last?.quote) last.lines.push(body)
      else out.push({ quote: true, lines: [body] })
      continue
    }
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence
    if (last && !last.quote) last.lines.push(line)
    else out.push({ quote: false, lines: [line] })
  }
  return out
    .map((p) => ({ quote: p.quote, text: p.quote ? p.lines.join('\n').trimEnd() : p.lines.join('\n').replace(/^\s*\n/, '').trimEnd() }))
    .filter((p) => p.text.trim())
}
