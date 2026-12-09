// The wusel MCP server's code review tools: a session reads the reviews the user made of its work (review_get),
// answers a comment (review_reply), and puts a review of its own into its chat (review_show). Each works on the
// calling session's reviews only: the store keeps one file per session and the tools never take a session.
// The reviews are the ones the side panel's Changes tab shows (shared/review-store.mts in wusel's state folder).
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, resolve } from 'node:path'
import {
  AGENT_STATUSES,
  type AgentStatus,
  anchorOf,
  type Anchored,
  type CommentKind,
  isOpen,
  KINDS,
  locate,
  newReviewId,
  openWarning,
  rangeKey,
  REPLIES_MAX,
  REPLY_MAX,
  type Review,
  type ReviewComment,
  type ReviewReply,
  REVIEW_SHOW,
  type ReviewShown,
  rowsOf,
  STATUS_LABEL,
  STATUSES,
  where
} from '../shared/review.mts'
import { ReviewStore } from '../shared/review-store.mts'
import { adapterOf, findRepo, rangeChanges, type Repo, repoText, resolveRange } from '../shared/vcs.mts'
import { STATE } from './state.mts'

export interface ReviewCtx {
  /** The calling session: the only one whose reviews the tools read or write. */
  session: string
  /** The folder Changes shows for it: its worktree, else its folder. */
  dir: string
  store: ReviewStore
  now?: () => number
}

/** The store main reads too: wusel's state folder, `reviews/`. */
export const defaultStore = (): ReviewStore => new ReviewStore(join(STATE, 'reviews'))

/** A tool answer that goes out as it is, not as JSON. */
export const PLAIN = Symbol('plain')
export type Plain = { [PLAIN]: string }

export const TITLE_MAX = 80
export const BODY_MAX = 4000
export const SHOW_COMMENTS_MAX = 50
/** review_get's answer without `review`, at most; past it, the reviews left out are named. */
const GET_CAP = 40_000
/** Quoted lines per comment in review_get. */
const QUOTE_LINES = 8

type Args = Record<string, unknown>
type Tool = { name: string; description: string; inputSchema: { type: string; required?: string[]; properties: Record<string, unknown> } }

export const REVIEW_TOOLS: Tool[] = [
  {
    name: 'review_get',
    description:
      "The code reviews the user made of this session's work in wusel's side panel (Changes): per comment its R number, status, where it sits in the file now (path:lines, found again by its text after edits), kind, text, the lines it is about, and the replies. Without `review`, every review of this session, newest first. Only this session's reviews.",
    inputSchema: { type: 'object', properties: { review: { type: 'string', description: 'A review id like rv-1a2b (optional).' } } }
  },
  {
    name: 'review_reply',
    description:
      "Answer one review comment of this session: the reply shows under the comment in wusel. Set status addressed when you fixed it (name the commit), or wontfix with the reason in text. The user then marks it done or asks to discuss further. Only this session's reviews.",
    inputSchema: {
      type: 'object',
      required: ['review', 'n', 'text'],
      properties: {
        review: { type: 'string', description: 'The review id, like rv-1a2b.' },
        n: { type: 'number', description: 'The comment\'s R number: 2 for R2.' },
        text: { type: 'string', description: `The reply, Markdown, at most ${REPLY_MAX} characters. With wontfix: the reason.` },
        status: { type: 'string', enum: [...AGENT_STATUSES], description: 'addressed (fixed) or wontfix (left as it is). Left out: the status stays.' },
        commit: { type: 'string', description: 'The commit that addresses it (a hash, at least 4 hex digits).' }
      }
    }
  },
  {
    name: REVIEW_SHOW,
    description:
      "Put a code review into this session's chat in wusel as a card: a click opens the side panel on Changes, in review mode, on that range. Makes the review of that range, or reuses this session's review of it. With comments you are the reviewer: each lands on its lines as a comment by you, for the user to read in the diff. Lines must be in the range's diff (changed lines or the context shown around them).",
    inputSchema: {
      type: 'object',
      properties: {
        range: {
          type: 'string',
          description: 'A commit, A..B or A.. (git revisions, or hg revisions and revsets). Default: the working copy against the base branch.'
        },
        repo: { type: 'string', description: "A git or Mercurial repository other than this session's own (any folder in it, absolute or ~/…)." },
        title: { type: 'string', description: `A short title for the card, at most ${TITLE_MAX} characters.` },
        comments: {
          type: 'array',
          description: `Your review comments, at most ${SHOW_COMMENTS_MAX}.`,
          items: {
            type: 'object',
            required: ['path', 'line', 'body'],
            properties: {
              path: { type: 'string', description: 'The file as the diff names it (relative to the repository folder).' },
              line: { type: 'number', description: 'First line, in the new version of the file.' },
              end_line: { type: 'number', description: 'Last line (default: line).' },
              side: { type: 'string', enum: ['new', 'old'], description: 'old: the numbers count in the old version (removed lines). Default new.' },
              kind: { type: 'string', enum: KINDS },
              body: { type: 'string', description: `Markdown, at most ${BODY_MAX} characters.` }
            }
          }
        }
      }
    }
  }
]

export const REVIEW_TOOL_NAMES = REVIEW_TOOLS.map((t) => t.name)

// ---- Arguments

function text(a: Args, k: string, max: number, required = false): string | null {
  const v = a[k]
  if (v == null || v === '') {
    if (required) throw new Error(`${k} is missing`)
    return null
  }
  if (typeof v !== 'string') throw new Error(`${k} must be a string`)
  const t = v.trim()
  if (!t && required) throw new Error(`${k} is empty`)
  if (t.length > max) throw new Error(`${k} is longer than ${max} characters`)
  return t || null
}

function reviewId(a: Args): string {
  const id = text(a, 'review', 20, true)!
  if (!/^rv-[0-9a-f]{4}$/.test(id)) throw new Error(`review "${id}" is not a review id like rv-1a2b`)
  return id
}

/** An R number: 2, "2" or "R2". */
function rNumber(v: unknown, k = 'n'): number {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().replace(/^R/i, '') : ''
  if (!/^\d{1,4}$/.test(s) || Number(s) < 1) throw new Error(`${k} must be an R number like 2 (for R2)`)
  return Number(s)
}

function line(v: unknown, k: string): number {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new Error(`${k} must be a whole number from 1`)
  return n
}

const home = homedir()
const tilde = (p: string): string => (p === home || p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p)

function notFound(id: string, list: Review[]): Error {
  return new Error(list.length ? `This session has no review ${id}. Its reviews: ${list.map((r) => r.id).join(', ')}.` : `This session has no review ${id}; it has no reviews.`)
}

const repoOf = async (r: Pick<Review, 'root'>, dir: string): Promise<Repo | null> => findRepo(r.root || dir)

// ---- review_get

const STATE_NOTE: Record<Anchored['state'], (c: ReviewComment) => string> = {
  here: () => '',
  moved: (c) => ` (moved, was :${c.start === c.end ? c.start : `${c.start}–${c.end}`})`,
  changed: () => ' (its lines changed since the comment)',
  gone: () => ' (outdated: its lines are gone)'
}

/** Where each comment of a review sits in its file now; a comment whose file cannot be read stays out. */
async function anchors(r: Review, repo: Repo | null): Promise<Map<number, Anchored & { path: string }>> {
  const out = new Map<number, Anchored & { path: string }>()
  if (!repo || !r.comments.length) return out
  const a = adapterOf(repo)
  const paths = [...new Set(r.comments.map((c) => c.path))]
  const textOf = async (p: string): Promise<string | null | undefined> => {
    const v = await repoText(repo, p)
    return v.kind === 'text' ? v.text : v.kind === 'missing' ? null : undefined
  }
  const now = new Map(await Promise.all(paths.map(async (p) => [p, await textOf(p)] as const)))
  const heads = new Map(await Promise.all(paths.map(async (p) => [p, await a.show(repo, r.head, p)] as const)))
  // A file gone from its place may have been renamed since the head: the diff since then says where to.
  let renamed: Map<string, string> | null = null
  for (const c of r.comments) {
    let path = c.path
    let t = now.get(path)
    if (t === null) {
      renamed ??= new Map(
        ((await a.diff(repo, r.head, null))?.files ?? []).filter((f) => f.status === 'renamed' && f.oldPath).map((f) => [f.oldPath!, f.path])
      )
      const to = renamed.get(path)
      if (to) {
        path = to
        t = await textOf(to)
      }
    }
    const at = locate(c, t, heads.get(c.path))
    if (at) out.set(c.n, { ...at, path })
  }
  return out
}

function counts(r: Review): string {
  return STATUSES.map((s) => [s, r.comments.filter((c) => c.status === s).length] as const)
    .filter(([, n]) => n)
    .map(([s, n]) => `${n} ${STATUS_LABEL[s]}`)
    .join(', ')
}

const stamp = (at: number): string => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
const indent = (t: string, by = '   '): string => t.split('\n').map((l) => (l ? by + l : l)).join('\n')

async function describe(r: Review, dir: string): Promise<string> {
  const repo = await repoOf(r, dir)
  const at = await anchors(r, repo)
  const head = [
    `${r.id}${r.title ? ` "${r.title}"` : ''}${r.by === 'agent' ? ' (your own review)' : ''}`,
    r.range.label,
    `repo ${tilde(r.root || dir)}`,
    counts(r) || 'no comments'
  ].join(' · ')
  const out = [head]
  for (const c of [...r.comments].sort((x, y) => x.n - y.n)) {
    const a = at.get(c.n)
    const place = a && a.state !== 'gone' ? where({ path: a.path, start: a.start, end: a.end }) : where(c)
    const note = a ? STATE_NOTE[a.state](c) : ''
    const side = c.side === 'old' ? ' (removed lines)' : ''
    const by = c.by === 'agent' ? ', by you' : ''
    out.push(`R${c.n} ${STATUS_LABEL[c.status]} ${c.kind}${by} ${place}${side}${note}`)
    const mixed = c.lines.some((l) => l.kind === 'add') && c.lines.some((l) => l.kind === 'del')
    const quoted = c.lines.slice(0, QUOTE_LINES).map((l) => `   | ${mixed ? (l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ') : ''}${l.text}`)
    if (c.lines.length > QUOTE_LINES) quoted.push(`   | … ${c.lines.length - QUOTE_LINES} more lines`)
    out.push(...quoted, indent(c.body.trim()))
    for (const x of c.replies ?? []) {
      const commit = x.commit ? `, commit ${x.commit.slice(0, 12)}` : ''
      out.push(`   ↳ ${x.by === 'agent' ? 'you' : 'the user'}, ${stamp(x.at)}${commit}:`, indent(x.text.trim(), '     '))
    }
  }
  return out.join('\n')
}

export async function reviewGet(ctx: ReviewCtx, a: Args): Promise<Plain> {
  const list = await ctx.store.list(ctx.session)
  const id = a.review == null || a.review === '' ? null : reviewId(a)
  if (id && !list.some((r) => r.id === id)) throw notFound(id, list)
  const shown = id ? list.filter((r) => r.id === id) : list
  if (!shown.length) return { [PLAIN]: 'This session has no code reviews.' }
  const parts: string[] = []
  let used = 0
  for (const [i, r] of shown.entries()) {
    const d = await describe(r, ctx.dir)
    if (!id && parts.length && used + d.length > GET_CAP) {
      parts.push(`Left out, too long for one answer: ${shown.slice(i).map((x) => x.id).join(', ')}. Ask for each with review.`)
      break
    }
    parts.push(d)
    used += d.length
  }
  const open = shown.some((r) => r.comments.some((c) => isOpen(c.status)))
  if (open) parts.push('Answer each open comment with review_reply: status addressed and the commit when fixed, wontfix and the reason when not.')
  return { [PLAIN]: parts.join('\n\n') }
}

// ---- review_reply

export async function reviewReply(ctx: ReviewCtx, a: Args): Promise<Record<string, unknown>> {
  const id = reviewId(a)
  const n = rNumber(a.n)
  const body = text(a, 'text', REPLY_MAX, true)!
  const status = text(a, 'status', 20)
  if (status && !(AGENT_STATUSES as readonly string[]).includes(status)) throw new Error(`status must be ${AGENT_STATUSES.join(' or ')}`)
  const commitText = text(a, 'commit', 64)
  if (commitText && !/^[0-9a-f]{4,64}$/i.test(commitText)) throw new Error(`commit "${commitText}" is not a commit hash`)
  const list = await ctx.store.list(ctx.session)
  const r0 = list.find((r) => r.id === id)
  if (!r0) throw notFound(id, list)
  if (!r0.comments.some((c) => c.n === n)) throw new Error(`${id} has no R${n}. Its comments: ${r0.comments.map((c) => `R${c.n}`).join(', ') || 'none'}.`)
  let commit: string | null = null
  if (commitText) {
    const repo = await repoOf(r0, ctx.dir)
    commit = repo ? await adapterOf(repo).rev(repo, commitText.toLowerCase()) : null
    if (!commit) throw new Error(`No commit ${commitText} in ${tilde(r0.root || ctx.dir)}.`)
  }
  const now = (ctx.now ?? Date.now)()
  const reply: ReviewReply = { by: 'agent', at: now, text: body, ...(commit ? { commit } : {}) }
  const out = await ctx.store.update(ctx.session, id, (r) => {
    if (!r) throw notFound(id, list)
    const c = r.comments.find((x) => x.n === n)
    if (!c) throw new Error(`${id} has no R${n}.`)
    if ((c.replies ?? []).length >= REPLIES_MAX) throw new Error(`R${n} has ${REPLIES_MAX} replies already.`)
    return {
      ...r,
      updated: now,
      comments: r.comments.map((x) =>
        x.n === n ? { ...x, status: (status as AgentStatus | null) ?? x.status, updated: now, replies: [...(x.replies ?? []), reply] } : x
      )
    }
  })
  const c = out!.comments.find((x) => x.n === n)!
  const left = out!.comments.filter((x) => isOpen(x.status)).map((x) => `R${x.n}`)
  return {
    review: id,
    comment: `R${n}`,
    status: STATUS_LABEL[c.status],
    ...(commit ? { commit: commit.slice(0, 12) } : {}),
    replies: c.replies?.length ?? 0,
    stillOpen: left.length ? left.join(', ') : 'none'
  }
}

// ---- review_show

/** `~` is home; a relative path counts from `from`. */
function expand(p: string, from: string): string {
  if (p === '~' || p.startsWith('~/')) return normalize(home + p.slice(1))
  return isAbsolute(p) ? normalize(p) : resolve(from, p)
}

const real = (p: string): Promise<string> => realpath(p).catch(() => p)

/**
 * The repository a review_show call means and the root its review keeps: the session's own folder for its own
 * repository (the string Changes compares with), else the other repository's top folder.
 */
async function showRepo(ctx: ReviewCtx, repoArg: string | null): Promise<{ repo: Repo; root: string }> {
  const own = await findRepo(ctx.dir)
  if (!repoArg) {
    if (!own) throw new Error(`${tilde(ctx.dir)} is not in a git or Mercurial repository; name one with repo.`)
    return { repo: own, root: ctx.dir }
  }
  const dir = expand(repoArg, ctx.dir)
  const other = await findRepo(dir)
  if (!other) throw new Error(`${tilde(dir)} is not in a git or Mercurial repository.`)
  if (own && (await real(own.top)) === (await real(other.top))) return { repo: own, root: ctx.dir }
  return { repo: { ...other, dir: other.top }, root: other.top }
}

type NewComment = Omit<ReviewComment, 'n' | 'created' | 'updated'>

export async function reviewShow(ctx: ReviewCtx, a: Args): Promise<ReviewShown & Record<string, unknown>> {
  const title = text(a, 'title', TITLE_MAX)?.replace(/\s+/g, ' ') ?? null
  const rangeText = text(a, 'range', 200)
  const { repo, root } = await showRepo(ctx, text(a, 'repo', 4096))
  const raw = a.comments == null ? [] : a.comments
  if (!Array.isArray(raw)) throw new Error('comments must be a list')
  if (raw.length > SHOW_COMMENTS_MAX) throw new Error(`at most ${SHOW_COMMENTS_MAX} comments`)
  const { range } = await resolveRange(repo, rangeText ? { kind: 'text', text: rangeText } : { kind: 'worktree' })
  const head = range.to ?? (await adapterOf(repo).head(repo)) ?? range.from

  // The agent's comments, anchored on the range's diff as the panel anchors a comment made in it.
  const made: NewComment[] = []
  if (raw.length) {
    const diff = await rangeChanges(repo, range.from, range.to)
    if (diff.error) throw new Error(diff.error)
    for (const [i, x] of raw.entries()) {
      const k = `comments[${i}]`
      if (!x || typeof x !== 'object') throw new Error(`${k} must be an object`)
      const o = x as Args
      const path = text(o, 'path', 4096, true)!.replace(/^\.\//, '')
      const start = line(o.line, `${k}.line`)
      const end = o.end_line == null || o.end_line === '' ? start : line(o.end_line, `${k}.end_line`)
      if (end < start) throw new Error(`${k}.end_line comes before line`)
      const side = o.side === 'old' ? 'old' : 'new'
      const kind = (text(o, 'kind', 20) ?? 'issue') as CommentKind
      if (!KINDS.includes(kind)) throw new Error(`${k}.kind must be one of ${KINDS.join(', ')}`)
      const body = text(o, 'body', BODY_MAX, true)!
      const f = diff.files.find((d) => d.path === path) ?? diff.files.find((d) => d.oldPath === path)
      if (!f) {
        const names = diff.files.slice(0, 12).map((d) => d.path)
        throw new Error(`${path} is not in the diff of ${range.label}. Its files: ${names.join(', ') || 'none'}${diff.files.length > names.length ? ', …' : ''}.`)
      }
      const rows = rowsOf(f)
      const no = (l: (typeof rows)[number]): number | null => (side === 'new' ? l.new : l.old)
      const first = rows.findIndex((l) => no(l) === start)
      const last = rows.findIndex((l) => no(l) === end)
      const all = first >= 0 && last >= first && rows.slice(first, last + 1).filter((l) => no(l) != null).length === end - start + 1
      if (!all) {
        const shown = f.hunks.map((h) => h.header.match(side === 'new' ? /\+(\d+)(?:,(\d+))?/ : /-(\d+)(?:,(\d+))?/)).filter((m): m is RegExpMatchArray => !!m)
        const spans = shown.map((m) => `${m[1]}–${Number(m[1]) + Math.max(0, Number(m[2] ?? 1) - 1)}`)
        throw new Error(
          `${path}:${start === end ? start : `${start}–${end}`} is not all in the diff of ${range.label}${side === 'old' ? ' (old side)' : ''}. It shows lines ${spans.join(', ') || 'none'}.`
        )
      }
      made.push({ ...anchorOf(f, rows, first, last), body, kind, at: { from: range.from, to: range.to }, status: 'open', sent: null, by: 'agent', replies: [] })
    }
  }

  const now = (ctx.now ?? Date.now)()
  let reused = false
  const added: string[] = []
  const mine = (r: Review): boolean => (r.root || ctx.dir) === root && rangeKey(r.range) === rangeKey(range)
  const out = await ctx.store.update(ctx.session, mine, (r, list) => {
    reused = !!r
    const base: Review = r ?? {
      v: 1,
      id: newReviewId(list.map((x) => x.id)),
      session: ctx.session,
      vcs: repo.vcs,
      root,
      range,
      head,
      created: now,
      updated: now,
      next: 1,
      comments: [],
      viewed: {},
      by: 'agent'
    }
    let next = base.next
    const comments = made.map((c) => {
      added.push(`R${next} ${where(c)}`)
      return { ...c, n: next++, created: now, updated: now }
    })
    return { ...base, ...(title ? { title } : {}), next, updated: now, comments: [...base.comments, ...comments] }
  })
  const r = out!
  return {
    review: r.id,
    root: r.root,
    range: r.range,
    title: r.title ?? null,
    comments: r.comments.length,
    reused,
    ...(added.length ? { added: added.join(', ') } : {}),
    shown: 'A card in your chat in wusel opens this review in the side panel when the user clicks it. Comments the user adds come back to you with review_get.'
  }
}

/** One of the review tools, for the calling session. */
export function reviewCall(ctx: ReviewCtx, name: string, a: Args): Promise<unknown> {
  if (name === 'review_get') return reviewGet(ctx, a)
  if (name === 'review_reply') return reviewReply(ctx, a)
  if (name === REVIEW_SHOW) return reviewShow(ctx, a)
  throw new Error(`unknown tool ${name}`)
}

/** archive_self's line about open review comments; null when there are none. */
export async function archiveNote(ctx: Pick<ReviewCtx, 'session' | 'store'>): Promise<string | null> {
  const w = openWarning(await ctx.store.list(ctx.session))
  return w && `${w} Say so in your reply: the user can answer them in wusel, or undo the archive.`
}
