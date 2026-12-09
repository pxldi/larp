// Code review in the side panel's Changes tab: what a review is, the message it sends to the session, and how
// `R3` in the chat finds its comment. Pure, so node --test runs it; main, the renderer and later the daemon's
// MCP tools share the types. No node: imports, the renderer loads it too.

import { type DiffFile, langOf } from './files.mts'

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
  kind: 'worktree' | 'commit' | 'range' | 'since'
  from: string
  to: string | null
  /** How the picker and the review message name it: "commit 1a2b3c4", "3 commits, 1a2b3c4 to 5d6e7f8". */
  label: string
}

/**
 * What the range picker asks for: the worktree view, one commit, the commits from `a` to `b` (both included),
 * `a` and everything after it, or a range as typed.
 */
export type RangePick = { kind: 'worktree' } | { kind: 'commit'; a: string } | { kind: 'range'; a: string; b: string } | { kind: 'since'; a: string } | { kind: 'text'; text: string }

/** What a root commit's diff starts from: git's empty tree (sha1 repositories), hg's null revision. */
export const rootParent = (vcs: Vcs): string => (vcs === 'hg' ? '0'.repeat(40) : '4b825dc642cb6eb9a060e54bf8d69288fbee4904')

/** The key a review is found by: the worktree view keeps its review while the base moves. */
export const rangeKey = (r: Pick<ReviewRange, 'kind' | 'from' | 'to'>): string => (r.kind === 'worktree' ? 'worktree' : `${r.from}..${r.to ?? 'wc'}`)

export type CommentKind = 'issue' | 'question' | 'nit'
export const KINDS: CommentKind[] = ['issue', 'question', 'nit']

/** Phase 2 adds outcomes after a fix ("done", "discuss"); phase 1 has open and resolved. */
export type CommentStatus = 'open' | 'resolved'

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

// ---- The message "Send review" puts in the composer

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

/**
 * The review as one message: a header line, then per comment its R number, place and kind, the lines it is
 * about and its text, then a closing line that asks for a commit or a reason per R number.
 */
export function reviewMessage(r: Pick<Review, 'id' | 'range'>, comments: ReviewComment[]): string {
  const list = [...comments].sort((a, b) => a.n - b.n)
  const count = list.length === 1 ? '1 comment' : `${list.length} comments`
  const parts = [`Code review ${r.id} of ${r.range.label}, ${count}:`]
  for (const c of list) {
    const side = c.side === 'old' ? ' before the change' : ''
    parts.push(`**R${c.n}** ${where(c)}${side} (${c.kind})\n${quoted(c)}\n${c.body.trim()}`)
  }
  const ns = list.map((c) => `R${c.n}`).join(', ')
  parts.push(`Fix each point in a commit of its own and name its R number in the commit message (${ns}), or tell me per R number why you leave it as it is.`)
  return parts.join('\n\n')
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
export const reviewHref = (review: string, n: number): string => `#wusel-review/${review}/R${n}`

export function parseReviewHref(href: string | null | undefined): { review: string; n: number } | null {
  const m = href?.match(/^#wusel-review\/(rv-[0-9a-f]{4})\/R(\d+)$/)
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
  /** Called when a session's reviews changed. */
  onChange(f: (session: string) => void): () => void
}

// ---- Where a comment sits in the diff shown

/** The rows of a file's diff in one list, as Changes draws them without the hunk headers. */
export const rowsOf = (f: DiffFile): AnchorLine[] => f.hunks.flatMap((h) => h.lines)

/** The rows a comment covers in this file's diff (indexes into rowsOf), or null when it is not in it. */
export function placeComment(
  c: Pick<ReviewComment, 'path' | 'side' | 'start' | 'end' | 'lines' | 'at'>,
  f: DiffFile,
  at: { from: string; to: string | null }
): { first: number; last: number } | null {
  if (c.path !== f.path) return null
  const rows = rowsOf(f)
  const side = c.side
  const no = (l: AnchorLine): number | null => (side === 'new' ? l.new : l.old)
  // Made on this very diff: the line numbers hold.
  if (c.at.from === at.from && c.at.to === at.to) {
    const first = rows.findIndex((l) => no(l) === c.start)
    const last = rows.findIndex((l) => no(l) === c.end)
    return first >= 0 && last >= first ? { first, last } : null
  }
  // Another step or range: the same lines by their text, the run nearest the old line number.
  const want = c.lines.filter((l) => (side === 'new' ? l.kind !== 'del' : l.kind !== 'add')).map((l) => l.text)
  if (!want.length) return null
  const on = rows.map((l, i) => ({ l, i })).filter(({ l }) => no(l) != null)
  let best: { first: number; last: number; d: number } | null = null
  for (let k = 0; k + want.length <= on.length; k++) {
    if (!want.every((t, j) => on[k + j].l.text === t)) continue
    // A run must be consecutive lines of the file.
    if (no(on[k + want.length - 1].l)! - no(on[k].l)! !== want.length - 1) continue
    const d = Math.abs(no(on[k].l)! - c.start)
    if (!best || d < best.d) best = { first: on[k].i, last: on[k + want.length - 1].i, d }
  }
  return best && { first: best.first, last: best.last }
}
