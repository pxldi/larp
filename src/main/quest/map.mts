// QUEST's API objects as LARP's board model: cards as issues, columns with their category, markdown as
// HTML, events as activity. No Electron and no network in here, so node --test runs it.
import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import type { Activity, Attachment, Checklist, Column, Comment, Issue, StatusCategory } from '../../../shared/board.ts'
import type * as S from './api.mts'

export const CATEGORY: Record<S.Category, StatusCategory> = { todo: 'new', doing: 'indeterminate', done: 'done' }
export const PRIORITY: Record<S.Priority, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' }

/**
 * Markdown as HTML. Raw HTML in the markdown stays escaped. Images stay `<img>`: the ticket view loads the
 * ones that are attachments through the tracker and turns the others into links.
 */
export function markdown(md: string): string {
  return micromark(md, { extensions: [gfm()], htmlExtensions: [gfmHtml()] })
}

export function toAttachment(a: S.Attachment, cover: S.Cover | null): Attachment {
  return {
    id: String(a.id),
    name: a.name,
    size: a.size,
    type: a.contentType,
    image: a.image,
    width: a.width,
    height: a.height,
    cover: cover?.attachmentId === a.id
  }
}

/** Plain text of markdown, for notifications. */
export const plain = (md: string): string =>
  md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export const columnsOf = (cols: S.Column[]): Column[] =>
  [...cols]
    .sort((a, b) => a.position - b.position)
    .map((c) => ({ name: c.name, statusIds: [String(c.id)], category: CATEGORY[c.category] }))

export interface MapContext {
  me: number
  columns: S.Column[]
  /** Titles of cards that may be parents (the board's top-level cards). */
  titles: Map<string, string>
  /** Newest event time per card key; comments and checklists change a card without touching updatedAt. */
  touched: Map<string, string>
}

const later = (a: string, b: string | undefined): string => (b && Date.parse(b) > Date.parse(a) ? b : a)

export function toIssue(c: S.Card, ctx: MapContext): Issue {
  const col = ctx.columns.find((x) => x.id === c.columnId)
  return {
    key: c.key,
    summary: c.title,
    statusId: String(c.columnId),
    statusName: col?.name ?? c.category,
    statusCategory: CATEGORY[col?.category ?? c.category],
    type: c.parentKey ? 'Sub-task' : 'Card',
    priority: c.priority ? PRIORITY[c.priority] : null,
    parent: c.parentKey ? { key: c.parentKey, summary: ctx.titles.get(c.parentKey) ?? c.parentKey } : null,
    points: null,
    labels: c.labels,
    updated: later(c.updatedAt, ctx.touched.get(c.key)),
    descriptionHtml: c.description.trim() ? markdown(c.description) : null,
    // QUEST has no sprints: every card on the board is in play.
    inSprint: true,
    subtask: c.parentKey != null,
    assignee: c.assignee?.name ?? null,
    mine: c.assignee?.id === ctx.me,
    typeIcon: null,
    priorityIcon: null,
    avatar: c.assignee?.avatarUrl ?? null,
    cover: c.cover?.url ?? null,
    checklist: c.checklist.total ? { ...c.checklist } : null
  }
}

export function toComment(c: S.Comment, me: S.Me): Comment {
  const mine = c.author.id === me.id && (c.via === null || c.via === me.via)
  return {
    id: String(c.id),
    author: c.via && c.via !== me.via ? `${c.author.name} · ${c.via}` : c.author.name,
    mine,
    avatar: c.author.avatarUrl,
    created: c.createdAt,
    html: markdown(c.body)
  }
}

export const toChecklist = (l: S.Checklist): Checklist => ({
  id: String(l.id),
  name: l.name,
  // QUEST keeps positions 0..n-1; the index is the same number and stays right if it ever has gaps.
  items: [...l.items].sort((a, b) => a.position - b.position).map((i, n) => ({ id: String(i.id), text: i.text, done: i.done, position: n }))
})

export const toChecklists = (lists: S.Checklist[]): Checklist[] => [...lists].sort((a, b) => a.position - b.position).map(toChecklist)

/**
 * Done by someone other than LARP's own user, as far as notifications go: another person, or my own account
 * through another token (an agent). My clicks in the browser and LARP's own writes are not news.
 */
export const byOthers = (e: S.QuestEvent, me: S.Me): boolean => !(e.actor.id === me.id && (e.via === null || e.via === me.via))

const FIELD: Record<S.CardField, string> = {
  title: 'Title',
  description: 'Description',
  priority: 'Priority',
  labels: 'Labels',
  assignee: 'Assignee',
  due: 'Due date',
  parent: 'Parent',
  cover: 'Cover'
}

/** What an event tells me about a card, or nothing when it is not worth a notification. */
export function toActivity(e: S.QuestEvent, summary: string): Activity[] {
  if (!e.cardKey) return []
  const base = { key: e.cardKey, summary, who: e.via ? `${e.actor.name} · ${e.via}` : e.actor.name, at: e.at }
  switch (e.type) {
    case 'comment.created':
      return [{ ...base, kind: 'comment', text: plain(e.comment.body).slice(0, 280) }]
    case 'card.moved':
      return [{ ...base, kind: 'status', text: `${e.from.name} → ${e.to.name}` }]
    case 'card.updated':
      return e.changes.map((c) =>
        c.field === 'assignee'
          ? { ...base, kind: 'assigned' as const, text: `assigned to ${(c.to as S.Person | null)?.name ?? 'nobody'}` }
          : { ...base, kind: 'change' as const, text: `${FIELD[c.field] ?? c.field} changed` }
      )
    case 'card.archived':
      return [{ ...base, kind: 'change', text: 'Archived' }]
    case 'card.restored':
      return [{ ...base, kind: 'change', text: 'Restored' }]
    case 'checklist.created':
    case 'checklist.updated':
      return [{ ...base, kind: 'change', text: `Checklist "${e.checklist.name}" changed` }]
    case 'attachment.added':
      return [{ ...base, kind: 'change', text: `Attached ${e.attachment.name}` }]
    case 'link.added':
      return [{ ...base, kind: 'change', text: `Linked ${e.link.kind} ${e.link.title ?? e.link.ref}` }]
    default:
      return []
  }
}
