// File paths in the chat become links that open the file in the session's side panel. The same refs main
// collects (shared/files.mts), so whatever the chat links, main lets the reader open.
import { createContext } from 'react'
import { defaultUrlTransform } from 'react-markdown'
import { asRef, findRefs, hrefRef } from '../../../../shared/files.mts'

/** The session whose chat this is (a subagent's chat belongs to its session). Null outside a session's chat. */
export const FileSession = createContext<string | null>(null)

type MdNode = { type: string; value?: string; url?: string; title?: string | null; children?: MdNode[] }

/**
 * A remark plugin: file references in text (`src/a.ts:42`) and code spans that are one reference turn into
 * links whose target is the reference itself. Code blocks and existing links stay as they are.
 */
export function linkFiles() {
  return (tree: MdNode) => {
    const walk = (n: MdNode): void => {
      if (!n.children || n.type === 'link' || n.type === 'linkReference') return
      const out: MdNode[] = []
      for (const c of n.children) {
        if (c.type === 'inlineCode' && c.value && asRef(c.value)) {
          out.push({ type: 'link', url: c.value.trim(), title: null, children: [c] })
          continue
        }
        if (c.type !== 'text' || !c.value) {
          walk(c)
          out.push(c)
          continue
        }
        let last = 0
        for (const r of findRefs(c.value)) {
          if (r.start > last) out.push({ type: 'text', value: c.value.slice(last, r.start) })
          const raw = c.value.slice(r.start, r.end)
          out.push({ type: 'link', url: raw, title: null, children: [{ type: 'text', value: raw }] })
          last = r.end
        }
        if (last < c.value.length) out.push({ type: 'text', value: c.value.slice(last) })
      }
      n.children = out
    }
    walk(tree)
  }
}

/** react-markdown drops link targets with an unknown scheme, and `a.ts:42` looks like one; file refs stay. */
export const urlTransform = (url: string): string => (hrefRef(url) ? url : defaultUrlTransform(url))
