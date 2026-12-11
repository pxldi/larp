// The Daily overview: what the user did yesterday and what is on today, from LARP's own data (sessions, their
// transcripts and PRs, git, the boards), plus a short priority plan the manager writes in one turn when it is on.
// The data part needs no model. The daemon builds it once a day and keeps it (daemon/daily.mts); these are the
// pure parts: the day window, the transcript count, grouping, ticket order, the plan's ask and its answer.
import type { CiState, PullRequest } from './protocol.ts'
import { MANAGER_PREFIX, SOUL_ORDER, type InboxItem, type ManagerAction } from './manager.mts'

export interface DailyRef {
  id: string
  name: string
  key: string | null
}
export interface DailySession extends DailyRef {
  /** The first line of its last reply yesterday. */
  last: string | null
  /** Prompts it got yesterday (the user's or a lead's), tool results not counted. */
  turns: number
}
export interface DailyPr {
  session: string
  sessionName: string
  number: number
  url: string
  title: string | null
  state: PullRequest['state']
  ci: CiState | null
  /** Yesterday: opened or merged then. */
  did?: 'opened' | 'merged' | null
}
export interface DailyCommit {
  repo: string
  hash: string
  subject: string
}
export interface DailyTicket {
  tracker: string
  key: string
  summary: string
  status: string
  category: 'new' | 'indeterminate' | 'done' | string
  priority: string | null
  updated: string
  mine: boolean
}
/** One project's part of yesterday (Other: sessions in no project). */
export interface DailyGroup {
  project: string | null
  name: string
  sessions: DailySession[]
  helpers: DailySession[]
  prs: DailyPr[]
  commits: DailyCommit[]
}
export interface DailyPlanItem {
  text: string
  why: string
}
export interface DailyPlan {
  items: DailyPlanItem[]
  /** Its answer as written, when it was not a list. */
  raw: string | null
  at: string
}
export interface Daily {
  /** The day it is for (local YYYY-MM-DD) and when it was built (ISO). */
  day: string
  builtAt: string
  yesterday: { day: string; groups: DailyGroup[]; tickets: DailyTicket[] }
  today: {
    inbox: InboxItem[]
    waiting: DailyRef[]
    prs: DailyPr[]
    stuck: (DailyRef & { text: string })[]
    tickets: DailyTicket[]
  }
  plan: DailyPlan | null
  /** asked: the manager writes it now; off: the manager is off, so there is none. */
  planState: 'none' | 'asked' | 'off'
  /** What the manager did on its own at the Auto level yesterday (shared/manager-auto.mts), from its log. */
  auto?: ManagerAction[]
  /** The priorities yesterday's end-of-day report set for today (shared/review-queue.mts); the plan starts from them. */
  carried?: DailyPlanItem[] | null
}

const pad = (n: number): string => String(n).padStart(2, '0')
export const localDay = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Today, and yesterday as [from, to): local midnights. */
export function dayWindow(now: number): { day: string; yesterday: string; from: number; to: number } {
  const d = new Date(now)
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime()
  return { day: localDay(now), yesterday: localDay(from), from, to }
}

const textOf = (content: unknown): string | null => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  if (content.some((c) => c?.type === 'tool_result')) return null
  const t = content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text as string)
  return t.length ? t.join('\n') : null
}

/**
 * A transcript's turns in [from, to): prompts it got (tool results and LARP's own notes are not turns) and the
 * first line of its last reply. Lines are Claude Code's JSONL records.
 */
export function turnsIn(lines: readonly string[], from: number, to: number): { turns: number; last: string | null } {
  let turns = 0
  let last: string | null = null
  for (const line of lines) {
    if (!line.includes('"timestamp"')) continue
    let r: { type?: string; timestamp?: string; isSidechain?: boolean; isMeta?: boolean; message?: { content?: unknown } }
    try {
      r = JSON.parse(line)
    } catch {
      continue
    }
    if (r.isSidechain || r.isMeta || !r.timestamp) continue
    const at = Date.parse(r.timestamp)
    if (!(at >= from && at < to)) continue
    const text = textOf(r.message?.content)
    if (!text?.trim()) continue
    if (r.type === 'user' && !text.startsWith('<')) turns++
    else if (r.type === 'assistant') last = text.trim().split('\n')[0].slice(0, 200)
  }
  return { turns, last }
}

/** Per project in the sidebar's order, Other last; empty projects left out. */
export function groupByProject<T extends { project: string | null }>(items: T[], projects: readonly { id: string; name: string }[]): { project: string | null; name: string; items: T[] }[] {
  const order = [...projects.map((p) => p.id), null]
  const out: { project: string | null; name: string; items: T[] }[] = []
  for (const id of order) {
    const items2 = items.filter((x) => x.project === id || (id === null && !projects.some((p) => p.id === x.project)))
    if (items2.length) out.push({ project: id, name: id ? projects.find((p) => p.id === id)!.name : 'Other', items: items2 })
  }
  return out
}

const RANK: Record<string, number> = { blocker: 0, highest: 0, critical: 1, high: 1, major: 2, medium: 2, normal: 2, minor: 3, low: 3, lowest: 4, trivial: 4 }
export const priorityRank = (p: string | null): number => (p ? (RANK[p.toLowerCase()] ?? 2.5) : 5)

/**
 * Tickets in the order to work on them: in progress before to do, then by priority, then the most recently
 * updated. The trackers give no due date, so there is none to sort by.
 */
export function sortTickets(list: DailyTicket[]): DailyTicket[] {
  const cat = (t: DailyTicket): number => (t.category === 'indeterminate' ? 0 : 1)
  return [...list].sort((a, b) => cat(a) - cat(b) || priorityRank(a.priority) - priorityRank(b.priority) || Date.parse(b.updated) - Date.parse(a.updated))
}

const REVIEW = /review/i
/** Yesterday's tickets: moved to done or to a review column then (last updated in the window). */
export const ticketsDone = (all: DailyTicket[], from: number, to: number): DailyTicket[] =>
  all.filter((t) => (t.category === 'done' || REVIEW.test(t.status)) && Date.parse(t.updated) >= from && Date.parse(t.updated) < to)
/** Today's tickets: mine, in to do or in progress (not in review). */
export const ticketsOpen = (all: DailyTicket[]): DailyTicket[] => sortTickets(all.filter((t) => t.mine && t.category !== 'done' && !REVIEW.test(t.status)))

/** The one turn the plan costs: what the manager is asked, with the data it plans from. */
export function planAsk(d: Daily, soul = false): string {
  const lines: string[] = [`${MANAGER_PREFIX} The user opened today's Daily overview. Write their plan for today: 3 to 5 items, most important first.${soul ? SOUL_ORDER : ''}`]
  lines.push('Answer only with the list, one item per line as "1. <what to do>: <one-line reason>". Use session names and ticket keys. No heading, nothing else.')
  lines.push('', 'Today:')
  for (const i of d.today.inbox) lines.push(`- "${i.name}" waits at a prompt: ${i.title}`)
  for (const s of d.today.waiting) lines.push(`- "${s.name}" waits for the user`)
  for (const s of d.today.stuck) lines.push(`- "${s.name}" looks stuck: ${s.text}`)
  for (const p of d.today.prs) lines.push(`- PR #${p.number} of "${p.sessionName}" is ${p.state}${p.ci ? `, CI ${p.ci.state}${p.ci.failing.length ? ` (${p.ci.failing.join(', ')})` : ''}` : ''}`)
  for (const t of d.today.tickets.slice(0, 12)) lines.push(`- Ticket ${t.key} "${t.summary}" (${t.status}${t.priority ? `, ${t.priority}` : ''})`)
  if (lines.at(-1) === 'Today:') lines.push('- nothing open')
  lines.push('', 'Yesterday:')
  for (const g of d.yesterday.groups) {
    const bits = [
      g.sessions.length ? `${g.sessions.length} session${g.sessions.length === 1 ? '' : 's'} (${g.sessions.map((s) => `"${s.name}"`).join(', ')})` : '',
      g.prs.filter((p) => p.did).length ? `PRs ${g.prs.filter((p) => p.did).map((p) => `#${p.number} ${p.did}`).join(', ')}` : '',
      g.commits.length ? `${g.commits.length} commit${g.commits.length === 1 ? '' : 's'}` : ''
    ].filter(Boolean)
    if (bits.length) lines.push(`- ${g.name}: ${bits.join('; ')}`)
  }
  if (d.yesterday.tickets.length) lines.push(`- Tickets done or in review: ${d.yesterday.tickets.map((t) => t.key).join(', ')}`)
  if (lines.at(-1) === 'Yesterday:') lines.push('- nothing recorded')
  if (d.carried?.length) lines.push('', 'Priorities the user set for today last evening:', ...d.carried.map((p, i) => `${i + 1}. ${p.text}${p.why ? `: ${p.why}` : ''}`))
  return lines.join('\n')
}

/** Its answer as plan items: numbered or bulleted lines, "what: why". Anything else stays as written. */
export function parsePlan(text: string, at: string): DailyPlan {
  const items: DailyPlanItem[] = []
  for (const l of text.split('\n')) {
    const m = l.match(/^\s*(?:\d+[.)]|[-*•])\s+(.+)$/)
    if (!m) continue
    const body = m[1].replace(/\*\*/g, '').trim()
    const cut = body.search(/:\s|\s[-–—]\s/)
    items.push(cut > 0 ? { text: body.slice(0, cut).trim(), why: body.slice(cut).replace(/^[:\s–—-]+/, '').trim() } : { text: body, why: '' })
  }
  return items.length ? { items: items.slice(0, 7), raw: null, at } : { items: [], raw: text.trim().slice(0, 2000), at }
}

/**
 * Whether opening the overview costs a turn: only with the manager on, once a day (Regenerate asks again), and
 * never while an ask is still out.
 */
export function planDue(o: { on: boolean; plan: DailyPlan | null; asked: boolean; force: boolean }): boolean {
  if (!o.on || o.asked) return false
  return o.force || !o.plan
}
