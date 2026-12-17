// Rules and data shared by the daemon and the review tab.
import type { PullRequest, Session, TranscriptItem } from './protocol.ts'

// ---- What a session's work looks like

export interface ReviewStats {
  files: number
  added: number
  removed: number
}

/**
 * A session's work at one moment: its diff against the base branch (null outside a repository), the commit it is on,
 * its PR, its newest attached result, and the files it edited with its edit tools (counted for folders without a
 * repository, where there is no diff).
 */
export interface Footprint {
  stats: ReviewStats | null
  head: string | null
  pr: string | null
  result: string | null
  edits: number
}

/** The same work gives the same key; a card comes back only for work whose key differs from the one last decided on. */
export const footKey = (f: Footprint): string =>
  JSON.stringify([f.stats ? [f.stats.files, f.stats.added, f.stats.removed] : null, f.head, f.pr, f.result, f.stats ? 0 : f.edits])

/** The PR number and the result id a footprint key holds, to tell a new PR or result from the one decided on. */
function outputsOf(key: string | null): { pr: string | null; result: string | null } {
  try {
    const v = key ? (JSON.parse(key) as unknown[]) : null
    return { pr: typeof v?.[2] === 'string' ? v[2].split(':')[0] : null, result: typeof v?.[3] === 'string' ? v[3] : null }
  } catch {
    return { pr: null, result: null }
  }
}

/** The commit a footprint key was taken at: a session on the base branch is diffed against it. */
export function headOf(key: string | null): string | null {
  try {
    const v = key ? (JSON.parse(key) as unknown[]) : null
    return typeof v?.[1] === 'string' ? v[1] : null
  } catch {
    return null
  }
}

/** There is something to look at: a diff, an open or merged PR, a result, or edits in a folder without a repository. */
export const hasWork = (f: Footprint): boolean => (f.stats ? f.stats.files > 0 : f.edits > 0) || !!f.pr || !!f.result

/** A PR as the footprint keeps it; a closed one (not merged) is no work to review. */
export const prKey = (pr: PullRequest | null | undefined): string | null => (pr && pr.state !== 'closed' ? `${pr.number}:${pr.state}` : null)

/** Tools that only read or talk to LARP: a turn with nothing else only chatted. attach_result counts through `result`. */
const READ_ONLY = /^(Read|Grep|Glob|LS|WebFetch|WebSearch|ToolSearch|TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|TaskOutput|AskUserQuestion|ExitPlanMode|EnterPlanMode|Skill|BashOutput|ListMcpResourcesTool|ReadMcpResourceTool)$/
const LARP_TOOL = /^mcp__(larp|wusel)__/
const EDIT = /^(Edit|MultiEdit|Write|NotebookEdit)$/

/** What new transcript items say about the work: a tool that may change things ran, and how many edits it made. */
export function workIn(items: readonly TranscriptItem[], since: number): { worked: boolean; edits: number } {
  let worked = false
  let edits = 0
  for (const i of items) {
    if (i.k !== 'tool' || !(Date.parse(i.at) >= since)) continue
    if (EDIT.test(i.tool)) edits++
    if (!READ_ONLY.test(i.tool) && !LARP_TOOL.test(i.tool)) worked = true
  }
  return { worked, edits }
}

// ---- Entering the queue

type EntryFacts = Pick<Session, 'running' | 'status' | 'ask' | 'waitsOn' | 'agents' | 'parent' | 'archived' | 'archivedBySelf'>

/** Helpers enter through verification by their lead. */
export const reviewable = (s: Pick<Session, 'parent'>): boolean => !s.parent

/**
 * Its turn has ended and nothing it started is still at work: no prompt, no helper or agent to wait for. A session
 * that archived itself (archive_self) after its turn counts too: the archive can land before the queue looks.
 */
export const settled = (s: EntryFacts): boolean =>
  reviewable(s) && !s.ask && !s.waitsOn && !(s.agents ?? 0) && (s.archived ? !!s.archivedBySelf : s.running && s.status === 'waiting')

/** work: its turn left work; done: it said so itself (archive_self); verified: its lead marked it done (mark_verified). */
export type EntryWhy = 'work' | 'done' | 'verified'

/**
 * Whether a settled session goes into the queue, and why. `work`: its footprint differs from the one last decided on
 * (`base`), so what was there before it started, or what the user accepted, does not count; and either it ran a tool
 * that may change things since (`worked`; a session that only chatted never comes in) and left a diff, or it has a
 * PR or an attached result that is new. `done`: it asked to be archived (archive_self) after doing something.
 */
export function entryOf(o: { s: EntryFacts & Pick<Session, 'archiveAfterTurn'>; foot: Footprint | null; base: string | null; worked: boolean; queued: boolean }): EntryWhy | null {
  if (o.queued || !settled(o.s)) return null
  const f = o.foot
  if (f && footKey(f) !== o.base) {
    const was = outputsOf(o.base)
    // A PR or result LARP saw appear: the baseline (its first turn LARP saw) is known.
    const fresh = o.base != null && ((!!f.result && f.result !== was.result) || (!!f.pr && f.pr.split(':')[0] !== was.pr))
    if (fresh || (o.worked && hasWork(f))) return 'work'
  }
  if (o.worked && (o.s.archiveAfterTurn || o.s.archivedBySelf)) return 'done'
  return null
}

/** Whether a queued session leaves the queue on this change: removed, put away by the user, or at work again. */
export function leaves(s: Pick<Session, 'archived' | 'archivedBySelf' | 'status' | 'wake' | 'running'> | undefined): boolean {
  if (!s) return true
  // archive_self archives it once its turn ended: the card stays, the user still decides.
  if (s.archived) return !s.archivedBySelf
  // A turn a background event started (a finished command, a Monitor event) does not undo the user's turn to decide.
  return s.running && s.status === 'working' && !s.wake
}

// ---- Cards

/** One card in the queue. Name, project, PR, CI, ticket and results come from the session itself when shown. */
export interface ReviewItem {
  session: string
  /** When it came in (ISO). */
  at: string
  why: EntryWhy
  stats: ReviewStats | null
  /** The start of its last reply, 2 to 3 lines. */
  summary: string | null
  /** A summary saved by an earlier release. */
  note?: { text: string; at: string } | null
  /** Its footprint's key when it came in: what Accept and Discard mark as decided. */
  foot: string
}

export const SUMMARY_LINES = 3
export const SUMMARY_MAX = 320

/** A reply as a card's summary: its first lines with text, at most three and SUMMARY_MAX characters. */
export function trimSummary(text: string | null | undefined, max = SUMMARY_MAX): string | null {
  if (!text?.trim()) return null
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s?)/, '').replace(/\*\*|__|`/g, '').trim())
    .filter(Boolean)
    .slice(0, SUMMARY_LINES)
  const out = lines.join('\n')
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out
}

/** Stats in one short phrase: "3 files, +40 −2". */
export const statsText = (s: ReviewStats | null): string | null =>
  s && s.files ? `${s.files} ${s.files === 1 ? 'file' : 'files'}, +${s.added} −${s.removed}` : null

/** The queue's order: oldest first, so what waits longest is on top. */
export const queueOrder = (list: readonly ReviewItem[]): ReviewItem[] => [...list].sort((a, b) => a.at.localeCompare(b.at))

// ---- Decisions

export type ReviewAction = 'accept' | 'again' | 'discard'
/** The three buttons and their keys. One place for the words, so the card, the log and the palette agree. */
export const ACTIONS: Record<ReviewAction, { label: string; key: string; done: string }> = {
  accept: { label: 'Accept', key: 'a', done: 'accepted' },
  again: { label: 'Needs work', key: 'n', done: 'sent back' },
  discard: { label: 'Discard', key: 'x', done: 'discarded' }
}

export interface TicketMove {
  tracker: string
  key: string
  from: { statusId: string; name: string }
  to: { statusId: string; name: string }
}

/** One decision of the user's on a card, newest last; Undo puts the card back and takes the rest back too. */
export interface ReviewDecision {
  id: string
  at: string
  session: string
  /** Its name and key then, for the log and the report after it is gone. */
  name: string
  key: string | null
  action: ReviewAction
  /** Needs work: what was typed into the session. */
  text?: string | null
  /** Needs work: held while the session waited at a prompt; null once it went in. */
  held?: boolean
  /** The card as it was, put back by Undo. */
  item: ReviewItem
  /** The footprint key decided on before (Undo puts it back). */
  base: string | null
  /** It was archived by this decision, and whether it ran before (Undo unarchives and resumes it). */
  archived: boolean
  wasRunning: boolean
  /** Accept moved its ticket on the board (main does it; Undo moves it back), or why it could not. */
  ticket?: TicketMove | null
  ticketNote?: string | null
  undone?: string | null
}

/** Accept and Discard can be taken back; a message that went into a session cannot. */
export const undoable = (d: Pick<ReviewDecision, 'action' | 'undone' | 'held'>): boolean => !d.undone && (d.action !== 'again' || !!d.held)
export const DECISIONS_MAX = 500

// ---- Settings (config.json `review`)

export interface ReviewSettings {
  /** Accept archives the session too (it stops). Off by default. */
  archive: boolean
  /** Accept moves a linked ticket into this column of its board, by tracker id (only LARP's own board integration). */
  columns: Record<string, string>
}
export const REVIEW_DEFAULTS: ReviewSettings = { archive: false, columns: {} }
const COLUMN_MAX = 60

export function parseReviewSettings(raw: unknown): ReviewSettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const cols = r.columns && typeof r.columns === 'object' && !Array.isArray(r.columns) ? (r.columns as Record<string, unknown>) : {}
  return {
    archive: r.archive === true,
    columns: Object.fromEntries(Object.entries(cols).filter(([k, v]) => k && typeof v === 'string' && v.trim() && v.trim().length <= COLUMN_MAX).map(([k, v]) => [k, (v as string).trim()]))
  }
}

/** A change from Settings; throws on a value it cannot take. A column of '' or null takes a board's column away. */
export function patchReviewSettings(old: ReviewSettings, patch: unknown): ReviewSettings {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('review: an object')
  const p = patch as Record<string, unknown>
  const next: ReviewSettings = { ...old, columns: { ...old.columns } }
  if ('archive' in p) {
    if (typeof p.archive !== 'boolean') throw new Error('review.archive: true or false')
    next.archive = p.archive
  }
  if ('columns' in p) {
    const c = p.columns
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('review.columns: an object of tracker ids to column names')
    for (const [k, v] of Object.entries(c)) {
      if (v === null || v === '') delete next.columns[k]
      else if (typeof v === 'string' && v.trim().length <= COLUMN_MAX) next.columns[k] = v.trim()
      else throw new Error(`review.columns.${k}: a column name of at most ${COLUMN_MAX} characters, or null`)
    }
  }
  return next
}

/** The board column Accept moves a ticket into, by name (case and spaces ignored), or null. */
export function columnFor<C extends { name: string }>(columns: readonly C[], want: string | undefined): { index: number; column: C } | null {
  const w = want?.trim().toLowerCase()
  if (!w) return null
  const index = columns.findIndex((c) => c.name.trim().toLowerCase() === w)
  return index < 0 ? null : { index, column: columns[index] }
}

// ---- The app's side (preload: window.reviewQueue; main: src/main/review-queue.mts)

export interface ReviewQueueApi {
  list: () => Promise<{ items: ReviewItem[]; decisions: ReviewDecision[]; held: string[] }>
  onChange: (cb: (e: { items: ReviewItem[]; decisions: ReviewDecision[] }) => void) => () => void
  /** Accept, Needs work (with the comment) or Discard; Accept also moves a linked ticket. */
  act: (session: string, action: ReviewAction, text?: string) => Promise<ReviewDecision>
  undo: (decision: string) => Promise<ReviewDecision & { ticketBack?: string | null }>
  settings: () => Promise<ReviewSettings>
  saveSettings: (patch: Partial<ReviewSettings>) => Promise<ReviewSettings>
}
