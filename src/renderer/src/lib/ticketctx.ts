// Tickets dropped onto a chat become context chips in its input box; the chips turn into a context block
// in front of the message when it is sent.
import type { Issue } from '../../../../shared/board'
import { issueUrl } from '../../../../shared/keys.mts'

const subs = new Map<string, Set<(key: string) => void>>()

export function addTicketContext(session: string, key: string): void {
  for (const f of subs.get(session) ?? []) f(key)
}

export function onTicketContext(session: string, f: (key: string) => void): () => void {
  if (!subs.has(session)) subs.set(session, new Set())
  subs.get(session)!.add(f)
  return () => subs.get(session)?.delete(f)
}

const plain = (html: string | null): string => {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('li:not([data-nest])').forEach((li) => {
    const task = li.getAttribute('data-task')
    li.prepend(task === 'done' ? '- [x] ' : task ? '- [ ] ' : '- ')
  })
  doc.querySelectorAll('p, li, h1, h2, h3, h4, tr, br').forEach((el) => el.append('\n'))
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim()
}

/** What Claude gets for a ticket: key, title, status, type, epic, description, sub-tasks. */
/** `link`: the tracker's ticket URL with `{key}`, if it has one. */
export function ticketContext(issue: Issue, subtasks: Issue[], link: string | null): string {
  const lines = [
    `## ${issue.key}: ${issue.summary}`,
    `Status: ${issue.statusName} · Type: ${issue.type}${issue.parent ? ` · ${issue.subtask ? 'Parent' : 'Epic'}: ${issue.parent.key} ${issue.parent.summary}` : ''}${link ? ` · ${issueUrl(link, issue.key)}` : ''}`
  ]
  const d = plain(issue.descriptionHtml)
  if (d) lines.push('', d.length > 3000 ? `${d.slice(0, 3000)} …` : d)
  if (subtasks.length) {
    lines.push('', 'Sub-tasks:')
    for (const s of subtasks) lines.push(`- ${s.key} [${s.statusName}] ${s.summary}`)
  }
  return lines.join('\n')
}
