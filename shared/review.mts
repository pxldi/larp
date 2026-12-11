// Code review in the side panel's Changes tab: what a review is, the message it sends to the session, and how
// `R3` in the chat finds its comment. Pure, so node --test runs it; main, the renderer and later the daemon's
// MCP tools share the types. No node: imports, the renderer loads it too.

import { type DiffFile, langOf } from './files.mts'
import { APP_ID, OLD_ID } from './brand.mts'

export type Vcs = 'git' | 'hg'

/** A commit as the range picker lists it. */
export interface Rev {
  node: string
  /** The short form the VCS prints: 7 characters for git, 12 for hg. */
  short: string
  subject: string
  author: string
  /** Commit time, ms. */
  date: number
  parents: string[]
}

/**
 * What Changes diffs. `from` is a commit; `to` is a commit, or null for the working copy (uncommitted edits
 * and untracked files included). `worktree` is today's view: the working copy against the point the branch
 * left its base, with `from` the base when it was resolved.
 */
export interface ReviewRange {
  /** `fixes`: what happened since a review's head, its comments re-anchored on it ("Review fixes"). */
  kind: 'worktree' | 'commit' | 'range' | 'since' | 'fixes'
  from: string
  to: string | null
  /** How the picker and the review message name it: "commit 1a2b3c4", "3 commits, 1a2b3c4 to 5d6e7f8". */
  label: string
  /** The review a `fixes` range shows. */
  review?: string
}

/**
 * What the range picker asks for: the worktree view, one commit, the commits from `a` to `b` (both included),
 * `a` and everything after it, or a range as typed.
 */
export type RangePick =
  | { kind: 'worktree' }
  | { kind: 'commit'; a: string }
  | { kind: 'range'; a: string; b: string }
  | { kind: 'since'; a: string }
  | { kind: 'text'; text: string }
  /** The commits after a review's head `a` and the uncommitted changes, for that review. */
  | { kind: 'fixes'; a: string; review: string }

/** What a root commit's diff starts from: git's empty tree (sha1 repositories), hg's null revision. */
export const rootParent = (vcs: Vcs): string => (vcs === 'hg' ? '0'.repeat(40) : '4b825dc642cb6eb9a060e54bf8d69288fbee4904')

/** The key a review is found by: the worktree view keeps its review while the base moves. */
export const rangeKey = (r: Pick<ReviewRange, 'kind' | 'from' | 'to' | 'review'>): string =>
  r.kind === 'worktree' ? 'worktree' : r.kind === 'fixes' ? `fixes:${r.review}` : `${r.from}..${r.to ?? 'wc'}`

export type CommentKind = 'issue' | 'question' | 'nit'
export const KINDS: CommentKind[] = ['issue', 'question', 'nit']

/**
 * `open` waits for an answer. The session's agent answers with review_reply: `addressed` (fixed, often with a
 * commit) or `wontfix` (left as it is, with a reason). The reviewer then marks it `done` (fixed) or `discuss`
 * (send it again in the follow-up), or `resolved` (settled without a fix). Phase 1 stored only open and
 * resolved, so a stored review needs no conversion; `migrateReview` maps anything else to open.
 */
export type CommentStatus = 'open' | 'resolved' | 'done' | 'discuss' | 'addressed' | 'wontfix'
export const STATUSES: CommentStatus[] = ['open', 'discuss', 'addressed', 'wontfix', 'done', 'resolved']
/** Still waiting for the session: the toggle's count, the Open filter, the board badge and the archive warning. */
export const isOpen = (s: CommentStatus): boolean => s === 'open' || s === 'discuss'
export const STATUS_LABEL: Record<CommentStatus, string> = {
  open: 'open',
  discuss: 'discuss further',
  addressed: 'addressed',
  wontfix: "won't fix",
  done: 'done',
  resolved: 'resolved'
}
/** The statuses the session's agent may set with review_reply; the reviewer's own stay with the reviewer. */
export const AGENT_STATUSES = ['addressed', 'wontfix'] as const
export type AgentStatus = (typeof AGENT_STATUSES)[number]

/** One answer under a comment: the session's agent (review_reply) or the reviewer in the panel. */
export interface ReviewReply {
  by: 'agent' | 'user'
  /** ms */
  at: number
  /** Markdown. */
  text: string
  /** The commit that addresses the comment, a full hash. */
  commit?: string | null
}
/** A reply's text, at most. */
export const REPLY_MAX = 4000
/** Replies under one comment, at most. */
export const REPLIES_MAX = 100

/** Open comments over all of a session's reviews: the Changes toggle, the board badge, the archive warnings. */
export const openCount = (reviews: Pick<Review, 'comments'>[]): number => reviews.reduce((n, r) => n + r.comments.filter((c) => isOpen(c.status)).length, 0)

/** The warning when a session with open review comments is archived; null when it has none. */
export function openWarning(reviews: Pick<Review, 'id' | 'comments'>[]): string | null {
  const open = reviews.map((r) => ({ id: r.id, ns: r.comments.filter((c) => isOpen(c.status)).map((c) => `R${c.n}`) })).filter((r) => r.ns.length)
  const n = open.reduce((a, r) => a + r.ns.length, 0)
  if (!n) return null
  return `This session has ${n === 1 ? '1 open review comment' : `${n} open review comments`} (${open.map((r) => `${r.id}: ${r.ns.join(', ')}`).join('; ')}).`
}

/** One diff row a comment covers, as it was shown. */
export interface AnchorLine {
  kind: 'add' | 'del' | 'ctx'
  text: string
  old: number | null
  new: number | null
}

export interface ReviewComment {
  /** The R number. Never reused in its review, also after a delete. */
  n: number
  path: string
  /** The path before a rename, when the file was renamed in the diff it was made on. */
  oldPath: string | null
  /** Which file the line numbers count in: the old one (removed lines) or the new one. */
  side: 'old' | 'new'
  start: number
  end: number
  /** The rows commented on, exactly. Re-anchoring after a fix starts from these. */
  lines: AnchorLine[]
  /** Up to CONTEXT lines on `side` before and after the rows, for finding them again. */
  before: string[]
  after: string[]
  /** The diff it was made on: the whole range or one step of it. `side` counts in `from` (old) or `to` (new). */
  at: { from: string; to: string | null }
  /** Markdown. */
  body: string
  kind: CommentKind
  status: CommentStatus
  created: number
  updated: number
  /** When it last went out in a "Send review" message; null before. */
  sent: number | null
  /** Who wrote it: the session's agent (review_show), or the reviewer in the panel when left out. */
  by?: 'agent'
  /** Answers under it, oldest first. Always an array once read through migrateReview. */
  replies?: ReviewReply[]
}

export interface Review {
  v: 1
  /** `rv-` and four hex digits, unique in its session. */
  id: string
  session: string
  vcs: Vcs
  /** The folder the comments' paths are relative to (the session's folder). */
  root: string
  range: ReviewRange
  /** The commit the range ended at when the review was made: `to`, or the working copy's parent. */
  head: string
  created: number
  updated: number
  /** The next R number. */
  next: number
  comments: ReviewComment[]
  /** Files ticked as viewed: path -> diffHash of the file then. A file whose diff changed shows unticked. */
  viewed: Record<string, string>
  /** A title the session's agent gave it (review_show). */
  title?: string
  /** The session's agent made it with review_show. */
  by?: 'agent'
  /** My overall note, written in the panel: it goes out after the comments with the next Send review. */
  note?: string
}

/**
 * A stored review as this version reads it. Phase 1's reviews (v 1, open or resolved) read as they are; a
 * status this version does not know reads as open and a missing `sent` as never sent. The version stays 1:
 * the new statuses only add values, and a v 2 would make an older build drop the file's reviews.
 */
export function migrateReview(raw: unknown): Review | null {
  const x = raw as Review | null
  if (!x || typeof x !== 'object' || x.v !== 1 || !Array.isArray(x.comments)) return null
  return {
    ...x,
    comments: x.comments.map((c) => ({
      ...c,
      status: STATUSES.includes(c?.status) ? c.status : 'open',
      sent: typeof c?.sent === 'number' ? c.sent : null,
      replies: Array.isArray(c?.replies) ? c.replies.filter(validReply) : []
    }))
  }
}

const validReply = (x: unknown): x is ReviewReply => {
  const r = x as ReviewReply
  return !!r && (r.by === 'agent' || r.by === 'user') && typeof r.at === 'number' && typeof r.text === 'string'
}

const replyKey = (r: ReviewReply): string => `${r.by}|${r.at}|${r.text}`

/**
 * A review the panel puts, laid over the one stored. The panel writes its whole copy, which can be older than
 * a write from the session's agent (review_reply, review_show) in between: per comment the newer one wins,
 * replies from both are kept, and comments added after the copy was taken (an R number from its `next` up)
 * stay. A comment the panel deleted (below its `next`) stays deleted.
 */
export function mergeReview(stored: Review | undefined, incoming: Review): Review {
  if (!stored) return incoming
  const mine = new Map(stored.comments.map((c) => [c.n, c]))
  const comments = incoming.comments.map((c) => {
    const s = mine.get(c.n)
    if (!s) return c
    const win = s.updated > c.updated ? s : c
    const seen = new Set<string>()
    const replies = [...(s.replies ?? []), ...(c.replies ?? [])]
      .filter((r) => !seen.has(replyKey(r)) && !!seen.add(replyKey(r)))
      .sort((a, b) => a.at - b.at)
    return { ...win, replies }
  })
  const added = stored.comments.filter((c) => c.n >= incoming.next)
  return {
    ...incoming,
    title: incoming.title ?? stored.title,
    by: incoming.by ?? stored.by,
    next: Math.max(incoming.next, stored.next),
    updated: Math.max(incoming.updated, stored.updated),
    comments: [...comments, ...added]
  }
}

/** Context lines kept on each side of a comment. */
export const CONTEXT = 3

export function newReviewId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken)
  for (;;) {
    const id = `rv-${Math.floor(random() * 0x10000)
      .toString(16)
      .padStart(4, '0')}`
    if (!used.has(id)) return id
  }
}

/** A short hash of a file's diff, so a viewed tick can tell when the file changed again. FNV-1a, 32 bit. */
export function diffHash(f: DiffFile): string {
  let h = 0x811c9dc5
  const eat = (s: string): void => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    h ^= 10
    h = Math.imul(h, 0x01000193)
  }
  eat(`${f.status} ${f.oldPath ?? ''} ${f.path} ${f.binary ? 'binary' : ''} ${f.added} ${f.removed}`)
  for (const hk of f.hunks) {
    eat(hk.header)
    for (const l of hk.lines) eat(`${l.kind[0]}${l.text}`)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

// ---- The message "Send review" types into the session

/** A code fence longer than any run of backticks in the code, so a fence inside the quoted lines stays code. */
export function fenceFor(code: string): string {
  let longest = 0
  for (const m of code.matchAll(/`+/g)) longest = Math.max(longest, m[0].length)
  return '`'.repeat(Math.max(3, longest + 1))
}

/** `src/a.ts:12` or `src/a.ts:12–14`. */
export function where(c: Pick<ReviewComment, 'path' | 'start' | 'end'>): string {
  return c.start === c.end ? `${c.path}:${c.start}` : `${c.path}:${c.start}–${c.end}`
}

/** The quoted rows: plain code when they are all on one side, else a diff with its +/- signs. */
function quoted(c: ReviewComment): string {
  const mixed = c.lines.some((l) => l.kind === 'add') && c.lines.some((l) => l.kind === 'del')
  const code = mixed ? c.lines.map((l) => `${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}${l.text}`).join('\n') : c.lines.map((l) => l.text).join('\n')
  const fence = fenceFor(code)
  const lang = mixed ? 'diff' : (langOf(c.path) ?? '')
  return `${fence}${lang}\n${code}\n${fence}`
}

export interface MessageOpts {
  /**
   * A later round of the same review: the header says it follows up, and each comment says whether it is new
   * or one the reviewer wants to discuss further.
   */
  followUp?: boolean
  /** Where comments sit now, when that is known (the Review fixes view): a moved comment names its new lines. */
  now?: ReadonlyMap<number, Pick<Anchored, 'start' | 'end' | 'state'>>
}

const CLOSING = 'Fix each point in a commit of its own and name its R number in the commit message'

/**
 * The review as one message: a header line, then per comment its R number, place and kind, the lines it is
 * about and its text, then a closing line that asks for a commit or a reason per R number.
 */
export function reviewMessage(r: Pick<Review, 'id' | 'range'>, comments: ReviewComment[], opts: MessageOpts = {}): string {
  const list = [...comments].sort((a, b) => a.n - b.n)
  const count = list.length === 1 ? '1 comment' : `${list.length} comments`
  const parts = [`${opts.followUp ? 'Follow-up to code review' : 'Code review'} ${r.id} of ${r.range.label}, ${count}:`]
  for (const c of list) {
    const side = c.side === 'old' ? ' before the change' : ''
    const now = opts.now?.get(c.n)
    const place = now && (now.state === 'moved' || now.state === 'changed') ? { ...c, start: now.start, end: now.end } : c
    // A comment whose lines are gone from the file says so: its place names where they were.
    const tag = (opts.followUp ? (c.sent == null ? ', new' : ', discuss further') : '') + (now?.state === 'gone' ? ', outdated' : '')
    parts.push(`**R${c.n}** ${where(place)}${side} (${c.kind}${tag})\n${quoted(c)}\n${c.body.trim()}`)
  }
  const ns = list.map((c) => `R${c.n}`).join(', ')
  parts.push(`${CLOSING} (${ns}), or tell me per R number why you leave it as it is.`)
  return parts.join('\n\n')
}

/**
 * The comments the next Send review takes without a click on their ticks: mine, open, and not sent yet or
 * marked Discuss further. The panel calls them the pending review ("3 comments").
 */
export function pendingOf(r: Pick<Review, 'comments'>): ReviewComment[] {
  return r.comments.filter((c) => c.by !== 'agent' && isOpen(c.status) && (c.sent == null || c.status === 'discuss'))
}

/**
 * The message Send review puts into the session: the review message for comments `ns` (in the review as it is
 * now; a comment deleted since is left out), then my note after the closing line, where parseReviewMessage
 * reads it as the text after the review. Null when none of the comments is left.
 */
export function reviewText(
  r: Pick<Review, 'id' | 'range' | 'comments'>,
  ns: number[],
  opts: { followUp?: boolean; now?: Record<number, Pick<Anchored, 'start' | 'end' | 'state'>>; note?: string } = {}
): string | null {
  const list = r.comments.filter((c) => ns.includes(c.n))
  if (!list.length) return null
  const now = opts.now ? new Map(Object.entries(opts.now).map(([n, a]) => [Number(n), a])) : undefined
  const text = reviewMessage(r, list, { followUp: opts.followUp, now })
  const note = opts.note?.trim()
  return note ? `${text}\n\n${note}` : text
}

/**
 * A Send review waiting in main for the session to take it: while a prompt waits there (nothing typed may
 * land in it), or while the session is stopped. Main builds the text when it goes (reviewText), from the review
 * as it is then, so an edit made while it waits goes along.
 */
export interface HeldReview {
  session: string
  review: string
  ns: number[]
  followUp: boolean
  /** Where the comments sit now (Review fixes), by R number. */
  now?: Record<number, Pick<Anchored, 'start' | 'end' | 'state'>>
  note?: string
  /** When I pressed Send, ms. */
  at: number
}

/** What a Send review did: went into the session now, or waits (`why`: a prompt, a stopped session). */
export type SendResult = { state: 'sent'; at: number } | { state: 'held'; why: 'prompt' | 'stopped' }

const HEADER = /^(Follow-up to code review|Code review) (rv-[0-9a-f]{4}) of (.+), (\d+) comments?:$/

/** A review message's first line: which review, whether a follow-up, its range label and comment count. */
export function reviewHeader(line: string): { id: string; followUp: boolean; label: string; count: number } | null {
  const m = line.match(HEADER)
  return m ? { id: m[2], followUp: m[1] !== 'Code review', label: m[3], count: Number(m[4]) } : null
}

export interface SentComment {
  n: number
  /** `src/a.ts:12–14` as the message names it. */
  where: string
  side: 'old' | 'new'
  kind: CommentKind
  /** `new` or `discuss further` in a follow-up, `outdated` for lines gone from the file (both: `new, outdated`). */
  tag: string | null
  /** The first line of its text. */
  first: string
}

export interface SentReview {
  id: string
  followUp: boolean
  label: string
  comments: SentComment[]
  /** What was written before the review (quotes) and after it (typed text). */
  before: string
  after: string
}

const ITEM = /^\*\*R(\d{1,4})\*\* (.+?)( before the change)? \((issue|question|nit)(?:, ([a-z ,]+))?\)$/

/**
 * A sent message that holds a review message, split into the review and the text around it. Null when there
 * is none or it is cut short (no closing line). Fences are skipped by their length, so code in them never
 * reads as a comment.
 */
export function parseReviewMessage(text: string): SentReview | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let h = -1
  let fence: string | null = null
  for (let i = 0; i < lines.length && h < 0; i++) {
    const f = lines[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null
    } else if (f) fence = f[1]
    else if (reviewHeader(lines[i])) h = i
  }
  if (h < 0) return null
  const head = reviewHeader(lines[h])!
  const comments: SentComment[] = []
  let cur: SentComment | null = null
  let inFence: string | null = null
  let afterFence = false
  for (let i = h + 1; i < lines.length; i++) {
    const l = lines[i]
    if (inFence) {
      if (l.trim() === inFence) {
        inFence = null
        afterFence = true
      }
      continue
    }
    if (l.startsWith(CLOSING)) {
      if (cur) comments.push(cur)
      return {
        id: head.id,
        followUp: head.followUp,
        label: head.label,
        comments,
        before: lines.slice(0, h).join('\n').trim(),
        after: lines.slice(i + 1).join('\n').trim()
      }
    }
    const m = l.match(ITEM)
    if (m && (lines[i - 1] ?? '') === '') {
      if (cur) comments.push(cur)
      cur = { n: Number(m[1]), where: m[2], side: m[3] ? 'old' : 'new', kind: m[4] as CommentKind, tag: m[5] ?? null, first: '' }
      afterFence = false
      const f = lines[i + 1]?.match(/^(`{3,})[^`]*$/)?.[1]
      if (f) {
        inFence = f
        i++
      }
      continue
    }
    if (cur && afterFence && !cur.first && l.trim()) cur.first = l.trim()
  }
  return null
}

/** A range label in a few words for the chat's review card: "4 commits", "commit 1a2b3c4", "working copy". */
export function shortScope(label: string): string {
  const n = label.match(/^(\d+ commits?)/)
  if (n) return n[1]
  const one = label.match(/^commit (\S+)/)
  if (one) return `commit ${one[1]}`
  if (/^the working copy/.test(label)) return 'working copy'
  if (/uncommitted/.test(label)) return 'uncommitted changes'
  return label
}

// ---- R numbers in the chat

export interface ReviewRef {
  start: number
  end: number
  review: string
  n: number
}

const REF = /(?<![\w#/.-])(?:(rv-[0-9a-f]{4})#)?R(\d{1,4})(?![\w-])/g

/**
 * The R numbers in a text that name a comment the session has: `rv-1a2b#R3` that review's R3, a bare `R3` the
 * R3 of the newest review that has one. Anything else stays text.
 */
export function findReviewRefs(text: string, reviews: Pick<Review, 'id' | 'updated' | 'comments'>[]): ReviewRef[] {
  if (!reviews.length) return []
  const newest = [...reviews].sort((a, b) => b.updated - a.updated)
  const out: ReviewRef[] = []
  for (const m of text.matchAll(REF)) {
    const n = Number(m[2])
    const r = m[1] ? reviews.find((x) => x.id === m[1]) : newest.find((x) => x.comments.some((c) => c.n === n))
    if (r && r.comments.some((c) => c.n === n)) out.push({ start: m.index, end: m.index + m[0].length, review: r.id, n })
  }
  return out
}

/** The link target a chip carries: a fragment, so react-markdown keeps it and no file or ticket check takes it. */
export const reviewHref = (review: string, n: number): string => `#larp-review/${review}/R${n}`

export function parseReviewHref(href: string | null | undefined): { review: string; n: number } | null {
  const m = href?.match(/^#larp-review\/(rv-[0-9a-f]{4})\/R(\d+)$/)
  return m ? { review: m[1], n: Number(m[2]) } : null
}

type MdNode = { type: string; value?: string; url?: string; title?: string | null; children?: MdNode[] }

/**
 * A remark plugin: R numbers in text turn into links to their comment. Code spans, code blocks and existing
 * links stay as they are (a code block has no children, a code span no text node).
 */
export function linkReviews(reviews: Pick<Review, 'id' | 'updated' | 'comments'>[]) {
  return () => (tree: MdNode) => {
    if (!reviews.length) return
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
        for (const r of findReviewRefs(c.value, reviews)) {
          if (r.start > last) out.push({ type: 'text', value: c.value.slice(last, r.start) })
          out.push({ type: 'link', url: reviewHref(r.review, r.n), title: null, children: [{ type: 'text', value: c.value.slice(r.start, r.end) }] })
          last = r.end
        }
        if (last < c.value.length) out.push({ type: 'text', value: c.value.slice(last) })
      }
      n.children = out
    }
    walk(tree)
  }
}

// ---- Between main and the renderer (window.reviews)

export interface ReviewsApi {
  /** The session's reviews, newest first. */
  list(session: string): Promise<Review[]>
  /** Store a review (made or changed in the panel). */
  put(review: Review): Promise<void>
  remove(session: string, id: string): Promise<void>
  /** Called when a session's reviews changed, or a held Send review went out or was cancelled. */
  onChange(f: (session: string) => void): () => void
  /**
   * Send a review into its session as one message. Main types it at once when no prompt waits there, else holds
   * it and types it once the prompt is answered. The comments count as sent only when the message went in.
   */
  send(held: Omit<HeldReview, 'at'>): Promise<SendResult>
  /** The session's Send reviews still waiting. */
  held(session: string): Promise<HeldReview[]>
  /** Take back a Send review that still waits; resolves to it (its note goes back into the panel), or null. */
  cancel(session: string, review: string): Promise<HeldReview | null>
}

// ---- Where a comment sits in the diff shown

/** The rows of a file's diff in one list, as Changes draws them without the hunk headers. */
export const rowsOf = (f: DiffFile): AnchorLine[] => f.hunks.flatMap((h) => h.lines)

/**
 * How a comment sits on the code now, against the text it was made on:
 * - `here`: the same lines, at the same line numbers
 * - `moved`: the same lines, at other line numbers
 * - `changed`: its lines were edited; the context around them is still there
 * - `gone`: its lines and the context around them are gone (outdated), or the file is
 */
export type AnchorState = 'here' | 'moved' | 'changed' | 'gone'

/** Where a comment sits in a file now: lines `start`..`end` of the file's current text (1-based). */
export interface Anchored {
  state: AnchorState
  start: number
  end: number
}

const same = (a: string, b: string): boolean => a.trimEnd() === b.trimEnd()

/** Where in `file` the lines `want` run, 0-based starts. */
function runs(file: string[], want: string[]): number[] {
  const out: number[] = []
  if (!want.length) return out
  for (let k = 0; k + want.length <= file.length; k++) if (want.every((t, j) => same(file[k + j], t))) out.push(k)
  return out
}

const nearest = (xs: number[], to: number): number => xs.reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a))

/**
 * Finds a comment in a file's current text, by the lines it was made on and the context around them. Line
 * numbers are compared with the comment's own (`start`), which count in the file it was made on. A comment on
 * removed lines (`side` old) is about code that is not there: it stays `here` while the gap where the lines
 * were is still there, and is `changed` when the lines came back or the gap was edited.
 */
export function relocate(
  c: Pick<ReviewComment, 'side' | 'start' | 'end' | 'lines' | 'before' | 'after'>,
  text: string | null,
  /** The line the comment's first line counts as in place at: its own `start`, or where it sat at the review's head. */
  base = c.start
): Anchored {
  const gone: Anchored = { state: 'gone', start: c.start, end: c.end }
  if (text == null) return gone
  const file = text.replace(/\r\n?/g, '\n').split('\n')
  if (file[file.length - 1] === '') file.pop()
  const want = c.lines.filter((l) => (c.side === 'new' ? l.kind !== 'del' : l.kind !== 'add')).map((l) => l.text)
  const old = c.side === 'old'
  // The lines themselves, the run nearest their old place. Lines with little in them (a lone `}`) are
  // everywhere: those count only where a line of their context still sits next to them.
  const ctx = (k: number): number =>
    c.before.filter((t, j) => t.trim() && same(file[k - c.before.length + j] ?? '\0', t)).length +
    c.after.filter((t, j) => t.trim() && same(file[k + want.length + j] ?? '\0', t)).length
  const weak = want.join('').replace(/\s/g, '').length < 12
  const exact = runs(file, want).filter((k) => !weak || ctx(k) > 0)
  if (exact.length) {
    const k = nearest(exact, base - 1)
    const at = { start: k + 1, end: k + want.length }
    return { state: old ? 'changed' : k + 1 === base ? 'here' : 'moved', ...at }
  }
  // The context: the lines before and after, nearest the old place, with the after-lines after the before-lines.
  const bs = c.before.length ? runs(file, c.before) : null
  const as = c.after.length ? runs(file, c.after) : null
  const hint = base - 1
  let pick: { b: number; a: number } | null = null
  // A missing context side (the comment sat at the start or end of the file) stands for that end of the file.
  const bList = bs ?? (as?.length ? [-c.before.length] : [])
  for (const b of bList) {
    const from = b + c.before.length
    const aList = as ?? (bs?.length ? [file.length] : [])
    const a = aList.filter((x) => x >= from).sort((x, y) => x - y)[0]
    if (a == null || a - from > Math.max(want.length * 3, want.length + 20)) continue
    if (!pick || Math.abs(from - hint) < Math.abs(pick.b + c.before.length - hint)) pick = { b, a }
  }
  if (pick) {
    const from = pick.b + c.before.length
    if (pick.a > from) return { state: 'changed', start: from + 1, end: pick.a }
    // Nothing between the context lines: the commented lines were taken out. For removed lines that is how
    // they were left; the comment sits on the line before the gap.
    return old ? { state: 'here', start: Math.max(1, from), end: Math.max(1, from) } : gone
  }
  // One side of the context alone: the lines after it (or before it) as many as there were.
  const n = Math.max(1, want.length)
  if (bs?.length) {
    const from = nearest(bs, hint - c.before.length) + c.before.length
    if (from < file.length) return { state: 'changed', start: from + 1, end: Math.min(file.length, from + n) }
  }
  if (as?.length) {
    const to = nearest(as, hint + want.length)
    if (to > 0) return { state: 'changed', start: Math.max(1, to - n + 1), end: to }
  }
  return gone
}

/**
 * Where a comment sits in its file's current text (null: not readable as text), with the file at the
 * review's head (`head`) as the starting point: a comment made on one step of a range counts its lines in that
 * commit, and at the head they may sit elsewhere already. Not found there (made on uncommitted lines), its own
 * numbers stand. Undefined when the current text is unknown (too large, binary): the comment stays unplaced.
 */
export function locate(
  c: Pick<ReviewComment, 'side' | 'start' | 'end' | 'lines' | 'before' | 'after'>,
  text: string | null | undefined,
  head: string | null | undefined
): Anchored | undefined {
  if (text === undefined) return undefined
  const was = head != null ? relocate(c, head) : null
  const base = was && (was.state === 'here' || was.state === 'moved') ? was.start : c.start
  return relocate(c, text, base)
}

export type Anchor = Pick<ReviewComment, 'path' | 'oldPath' | 'side' | 'start' | 'end' | 'lines' | 'before' | 'after'>

/** The comment's anchor for rows `a`..`b` of a file's diff: the side its numbers count in, the rows, the context. */
export function anchorOf(f: DiffFile, rows: AnchorLine[], a: number, b: number): Anchor {
  const picked = rows.slice(a, b + 1)
  const side = picked.some((l) => l.kind !== 'del') ? 'new' : 'old'
  const nums = picked.map((l) => (side === 'new' ? l.new : l.old)).filter((x): x is number => x != null)
  const onSide = (l: AnchorLine): boolean => (side === 'new' ? l.kind !== 'del' : l.kind !== 'add')
  return {
    path: f.path,
    oldPath: f.oldPath,
    side,
    start: Math.min(...nums),
    end: Math.max(...nums),
    lines: picked.map((l) => ({ ...l })),
    before: rows.slice(0, a).filter(onSide).slice(-CONTEXT).map((l) => l.text),
    after: rows.slice(b + 1).filter(onSide).slice(0, CONTEXT).map((l) => l.text)
  }
}

/** The rows a comment covers in this file's diff (indexes into rowsOf), and how it sits there; null when it is not in it. */
export function placeComment(
  c: Pick<ReviewComment, 'path' | 'side' | 'start' | 'end' | 'lines' | 'at'>,
  f: DiffFile,
  at: { from: string; to: string | null },
  /**
   * Where the comment sits in the file's current text (relocate), for a diff that ends at the working copy:
   * its rows are the ones with those new line numbers. `path` is the file it was found in after a rename.
   */
  now?: (Anchored & { path?: string }) | null
): { first: number; last: number; state: AnchorState } | null {
  if (c.path !== f.path && !(now?.path && now.path === f.path)) return null
  const rows = rowsOf(f)
  const side = c.side
  const no = (l: AnchorLine): number | null => (side === 'new' ? l.new : l.old)
  const want = c.lines.filter((l) => (side === 'new' ? l.kind !== 'del' : l.kind !== 'add')).map((l) => l.text)
  // Made on this very diff: the line numbers hold. A diff that ends at the working copy can have changed
  // under the comment since, so there the rows must still read the same.
  if (c.at.from === at.from && c.at.to === at.to && (!now || now.state === 'here')) {
    const first = rows.findIndex((l) => no(l) === c.start)
    const last = rows.findIndex((l) => no(l) === c.end)
    if (first >= 0 && last >= first) {
      const got = rows.slice(first, last + 1).filter((l) => no(l) != null).map((l) => l.text)
      if (at.to !== null || (got.length === want.length && got.every((t, j) => same(t, want[j])))) return { first, last, state: 'here' }
    }
    if (at.to !== null) return null
  }
  if (now && at.to === null) {
    if (now.state === 'gone') return null
    // Old-side comments too sit on the new side now: a restored line, or the line before the gap.
    const idx = rows.map((l, i) => ({ l, i })).filter(({ l }) => l.new != null && l.new >= now.start && l.new <= now.end)
    // Lines the fixes did not touch are not in the diff.
    if (!idx.length) return null
    return { first: idx[0].i, last: idx[idx.length - 1].i, state: now.state }
  }
  // Another step or range: the same lines by their text, the run nearest the old line number.
  if (!want.length) return null
  const on = rows.map((l, i) => ({ l, i })).filter(({ l }) => no(l) != null)
  let best: { first: number; last: number; d: number; at: number } | null = null
  for (let k = 0; k + want.length <= on.length; k++) {
    if (!want.every((t, j) => same(on[k + j].l.text, t))) continue
    // A run must be consecutive lines of the file.
    if (no(on[k + want.length - 1].l)! - no(on[k].l)! !== want.length - 1) continue
    const d = Math.abs(no(on[k].l)! - c.start)
    if (!best || d < best.d) best = { first: on[k].i, last: on[k + want.length - 1].i, d, at: no(on[k].l)! }
  }
  return best && { first: best.first, last: best.last, state: best.at === c.start ? 'here' : 'moved' }
}

/**
 * Where a comment shows in a file's diff in the Changes tab. `cur`: where it sits in the file's current text
 * (locate), known on a diff that ends at the working copy. Review fixes places by the current text. Any other
 * view tries the diff the comment was made on first (a deleted file has no current text), then the current
 * text; null when it is not in this file's diff, which for a `gone` comment means outdated.
 */
export function placeInView(
  c: Pick<ReviewComment, 'path' | 'side' | 'start' | 'end' | 'lines' | 'at'>,
  f: DiffFile,
  at: { from: string; to: string | null },
  cur: (Anchored & { path?: string }) | null | undefined,
  fixes: boolean
): { first: number; last: number; state: AnchorState } | null {
  const now = at.to === null ? cur : null
  if (fixes) return placeComment(c, f, at, now)
  return placeComment(c, f, at) ?? (now && now.state !== 'gone' ? placeComment(c, f, at, now) : null)
}

// ---- review_show in the chat

export const REVIEW_SHOW = 'review_show'
/** The MCP server's name in the config the daemon hands the CLIs, and its name before the rename, which
 * transcripts from then still carry. */
const SERVERS: unknown[] = [APP_ID, OLD_ID]

/** A value agy may log JSON-encoded a second time ("\"larp\""). */
function unquote(v: unknown): unknown {
  if (typeof v !== 'string' || !/^\s*["{[]/.test(v)) return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}

/**
 * The arguments of a review_show call, or null for any other call. Claude Code names the tool
 * `mcp__larp__review_show`; agy logs every MCP call as `call_mcp_tool` with the server, tool and arguments.
 */
export function reviewShowArgs(c: { tool: string; args: Record<string, unknown> }): Record<string, unknown> | null {
  if (SERVERS.some((s) => c.tool === `mcp__${s}__${REVIEW_SHOW}`)) return c.args
  if (c.tool !== 'call_mcp_tool' || !SERVERS.includes(unquote(c.args.ServerName)) || unquote(c.args.ToolName) !== REVIEW_SHOW) return null
  const a = unquote(c.args.Arguments)
  return a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : {}
}

export const isReviewShowCall = (c: { tool: string; args: Record<string, unknown> }): boolean => reviewShowArgs(c) != null

/** What review_show answers: enough for its chat card to open the review without the store. */
export interface ReviewShown {
  review: string
  /** The folder the review's paths count from (Changes' root for it). */
  root: string
  range: ReviewRange
  title: string | null
  comments: number
}

/** The answer of a finished review_show call; null while it runs or when it failed. */
export function reviewShown(c: { result?: { ok: boolean; text: string } }): ReviewShown | null {
  const text = c.result?.ok ? c.result.text : null
  if (!text) return null
  for (const t of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    try {
      const r = JSON.parse(t) as ReviewShown
      if (r && typeof r.review === 'string' && /^rv-[0-9a-f]{4}$/.test(r.review) && typeof r.root === 'string' && r.range && typeof r.range.from === 'string') return r
    } catch {
      /* next */
    }
  }
  return null
}
