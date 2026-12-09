// Syntax highlighting for the reader, line by line. lowlight is highlight.js as a syntax tree; the chat's code
// blocks already bundle it (rehype-highlight) with the same common grammars, so the reader adds no weight.
import { common, createLowlight } from 'lowlight'

const low = createLowlight(common)

/** A run of text and the highlight.js classes around it (`hljs-keyword`), or none. */
export interface Token {
  t: string
  c: string | null
}

/** Above this the reader shows plain lines: highlighting a huge file would block the window. */
export const HIGHLIGHT_MAX = 400_000

type HastNode = { type: string; value?: string; properties?: { className?: unknown }; children?: HastNode[] }

/**
 * The file as lines of tokens. highlight.js spans can cross line ends (a block comment); each line gets its own
 * copy of the classes it is inside, so every line renders on its own.
 */
export function highlightLines(code: string, lang: string | null): Token[][] {
  const plain = (): Token[][] => code.split('\n').map((l) => (l ? [{ t: l, c: null }] : []))
  if (!lang || code.length > HIGHLIGHT_MAX || !low.registered(lang)) return plain()
  let tree: HastNode
  try {
    tree = low.highlight(lang, code) as unknown as HastNode
  } catch {
    return plain()
  }
  const lines: Token[][] = [[]]
  const walk = (n: HastNode, cls: string[]): void => {
    if (n.type === 'text') {
      const parts = (n.value ?? '').split('\n')
      parts.forEach((p, i) => {
        if (i > 0) lines.push([])
        if (p) lines[lines.length - 1].push({ t: p, c: cls.length ? cls.join(' ') : null })
      })
      return
    }
    const own = n.properties?.className
    const next = Array.isArray(own) ? [...cls, ...own.map(String)] : cls
    for (const c of n.children ?? []) walk(c, next)
  }
  walk(tree, [])
  return lines
}
