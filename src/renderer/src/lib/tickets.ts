// Ticket keys in Claude's answers become links to their tracker, with the title from the board as tooltip.
import { createContext } from 'react'
import { issueUrl } from '../../../../shared/keys.mts'

export interface TicketInfo {
  /** Key prefix -> the tracker's ticket URL with `{key}`. */
  links: Record<string, string>
  tickets: Record<string, { summary: string; status: string }>
}

export const TicketContext = createContext<TicketInfo>({ links: {}, tickets: {} })

type MdNode = { type: string; value?: string; url?: string; title?: string | null; children?: MdNode[] }

/**
 * A remark plugin: keys of projects I have tickets in (PROJ-123, not UTF-8) turn into links, except inside
 * code and existing links.
 */
export function linkTickets(info: TicketInfo) {
  // Prefixes that have tickets on a board, as before: not every word-like key of a tracker's projects.
  const projects = [...new Set(Object.keys(info.tickets).map((k) => k.split('-')[0]))].filter((p) => info.links[p])
  return () => (tree: MdNode) => {
    if (!projects.length) return
    const re = new RegExp(`\\b(?:${projects.join('|')})-\\d+\\b`, 'g')
    const walk = (n: MdNode): void => {
      if (!n.children || n.type === 'link' || n.type === 'linkReference') return
      const out: MdNode[] = []
      for (const c of n.children) {
        if (c.type !== 'text' || !c.value) {
          walk(c)
          out.push(c)
          continue
        }
        let last = 0
        for (const m of c.value.matchAll(re)) {
          if (m.index > last) out.push({ type: 'text', value: c.value.slice(last, m.index) })
          out.push({
            type: 'link',
            url: issueUrl(info.links[m[0].split('-')[0]], m[0]),
            title: info.tickets[m[0]]?.summary ?? null,
            children: [{ type: 'text', value: m[0] }]
          })
          last = m.index + m[0].length
        }
        if (last < c.value.length) out.push({ type: 'text', value: c.value.slice(last) })
      }
      n.children = out
    }
    walk(tree)
  }
}
