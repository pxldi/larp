// The commit ranges Changes can show, for git and Mercurial: which repository a folder is in, recent commits,
// what a range the user typed means, and the diff of a range as data. Read only: git without optional locks,
// hg with HGPLAIN and no pager. Mercurial prints git-style diffs with --git, so shared/files.mts parses both.
// No electron import, so node --test loads it.
import { execFile } from 'node:child_process'
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { type Changes, type DiffFile, parseDiff, type RepoText, type Revisions } from '../../shared/files.mts'
import { type RangePick, type ReviewRange, type Rev, rootParent, type Vcs } from '../../shared/review.mts'

export interface Repo {
  vcs: Vcs
  /** The repository's top folder. */
  top: string
  /** The session's folder; diff paths are relative to it. */
  dir: string
}

/** Untracked files a working copy diff shows; the rest are counted. */
export const UNTRACKED_MAX = 60
/** Commits one range lists at most. */
export const COMMITS_MAX = 500
const FILE_MAX = 2_000_000

/** A full commit hash, as main hands them to the renderer and takes them back. */
export const isNode = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(s)

const exists = (p: string): Promise<boolean> => stat(p).then(
  () => true,
  () => false
)

/** The repository the folder is in: the nearest `.git` or `.hg` upwards wins. */
export async function findRepo(dir: string): Promise<Repo | null> {
  for (let d = dir; ; d = dirname(d)) {
    if (await exists(join(d, '.git'))) return { vcs: 'git', top: d, dir }
    if (await exists(join(d, '.hg'))) return { vcs: 'hg', top: d, dir }
    if (dirname(d) === d) return null
  }
}

function run(cmd: string, cwd: string, args: string[], env: NodeJS.ProcessEnv, anyExit = false): Promise<string | null> {
  return new Promise((ok) => {
    execFile(cmd, args, { cwd, timeout: 20_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env, LC_ALL: 'C' } }, (err, out) =>
      ok(err && !(anyExit && out) ? null : out)
    )
  })
}

const git = (cwd: string, args: string[], anyExit = false): Promise<string | null> =>
  run('git', cwd, ['-c', 'core.quotePath=false', ...args], { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }, anyExit)

const hg = (cwd: string, args: string[]): Promise<string | null> =>
  run('hg', cwd, ['--noninteractive', '--config', 'ui.paginate=false', ...args], { HGPLAIN: '1', HGENCODING: 'utf-8' })

const GIT_DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M']
const EMPTY_TREE = rootParent('git')
const HG_NULL = rootParent('hg')

/** A file that is not under version control, as an added file of a diff. */
async function untrackedFile(dir: string, path: string): Promise<DiffFile> {
  const f: DiffFile = { path, oldPath: null, status: 'added', binary: false, untracked: true, added: 0, removed: 0, hunks: [] }
  const st = await stat(join(dir, path)).catch(() => null)
  if (!st?.isFile() || st.size > FILE_MAX) return f
  const bytes = await readFile(join(dir, path))
  if (bytes.subarray(0, 8000).includes(0)) return { ...f, binary: true }
  const lines = bytes.toString('utf8').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  if (!lines.length) return f
  return {
    ...f,
    added: lines.length,
    hunks: [{ header: `@@ -0,0 +1,${lines.length} @@`, lines: lines.map((text, i) => ({ kind: 'add', text, old: null, new: i + 1 })) }]
  }
}

/** A plain short label for a commit. */
const shortOf = (vcs: Vcs, node: string): string => node.slice(0, vcs === 'hg' ? 12 : 7)

export interface Adapter {
  /** The branch (git) or branch and bookmark (hg) the working copy is on. */
  branch(r: Repo): Promise<string | null>
  /** The point the work left its base branch, and that branch's name. */
  base(r: Repo): Promise<{ ref: string; node: string } | null>
  /** The working copy's parent commit. */
  head(r: Repo): Promise<string | null>
  /** The newest commits up to the working copy's parent, newest first. */
  log(r: Repo, limit: number): Promise<Rev[]>
  /** The commits after `from` up to `to` (null: the working copy's parent), oldest first. */
  commits(r: Repo, from: string, to: string | null): Promise<Rev[]>
  /** The first parent of a commit; for a root commit, what the diff of a root commit starts from. */
  parent(r: Repo, node: string): Promise<string>
  /** One revision as typed (a hash, a branch, `HEAD~2`, an hg revset of one commit) as a full hash. */
  rev(r: Repo, text: string): Promise<string | null>
  /** The commit both histories share. */
  ancestor(r: Repo, a: string, b: string): Promise<string | null>
  /** An hg revset as its commits, oldest first; git: null. */
  revset(r: Repo, text: string): Promise<string[] | null>
  /** The changes from `from` to `to` (null: the working copy, untracked files included), paths relative to r.dir. */
  diff(r: Repo, from: string, to: string | null): Promise<{ files: DiffFile[]; more: number } | null>
  /** A file's content at a commit, or null. */
  show(r: Repo, node: string, path: string): Promise<string | null>
}

// ---- git

const GIT_LOG = '--format=%H%x1f%P%x1f%an%x1f%at%x1f%s%x1e'
function gitRevs(out: string | null): Rev[] {
  return (out ?? '')
    .split('\x1e')
    .map((x) => x.replace(/^\n/, ''))
    .filter(Boolean)
    .map((x) => {
      const [node, parents, author, at, subject] = x.split('\x1f')
      return { node, short: shortOf('git', node), subject: subject ?? '', author: author ?? '', date: Number(at) * 1000, parents: parents ? parents.split(' ') : [] }
    })
}

export const gitAdapter: Adapter = {
  async branch(r) {
    return (await git(r.dir, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() || null
  },
  async base(r) {
    let ref = (await git(r.dir, ['rev-parse', '--abbrev-ref', 'origin/HEAD']))?.trim()
    if (!ref || ref === 'origin/HEAD') {
      ref = undefined
      for (const x of ['origin/main', 'origin/master', 'main', 'master'])
        if (await git(r.dir, ['rev-parse', '--verify', '--quiet', `${x}^{commit}`])) {
          ref = x
          break
        }
    }
    if (!ref) return null
    const node = (await git(r.dir, ['merge-base', 'HEAD', ref]))?.trim()
    return node ? { ref, node } : null
  },
  async head(r) {
    return (await git(r.dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']))?.trim() || null
  },
  async log(r, limit) {
    return gitRevs(await git(r.dir, ['log', '-n', String(limit), GIT_LOG, 'HEAD', '--']))
  },
  async commits(r, from, to) {
    const tip = to ?? 'HEAD'
    const range = from === EMPTY_TREE ? [tip] : [`${from}..${tip}`]
    return gitRevs(await git(r.dir, ['log', '--reverse', '--topo-order', '-n', String(COMMITS_MAX), GIT_LOG, ...range, '--'])).slice(-COMMITS_MAX)
  },
  async parent(r, node) {
    return (await git(r.dir, ['rev-parse', '--verify', '--quiet', `${node}^1^{commit}`]))?.trim() || EMPTY_TREE
  },
  async rev(r, text) {
    return (await git(r.dir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${text}^{commit}`]))?.trim() || null
  },
  async ancestor(r, a, b) {
    return (await git(r.dir, ['merge-base', a, b]))?.trim() || null
  },
  async revset() {
    return null
  },
  async diff(r, from, to) {
    const out = await git(r.dir, [...GIT_DIFF, '--relative', from, ...(to ? [to] : []), '--', '.'])
    if (out == null) return null
    const files = parseDiff(out)
    let more = 0
    if (!to) {
      // ls-files lists what is under its working directory, relative to it.
      const untracked = ((await git(r.dir, ['ls-files', '--others', '--exclude-standard', '-z'])) ?? '').split('\0').filter(Boolean)
      for (const p of untracked.slice(0, UNTRACKED_MAX)) files.push(await untrackedFile(r.dir, p))
      more = Math.max(0, untracked.length - UNTRACKED_MAX)
    }
    files.sort((a, b) => a.path.localeCompare(b.path))
    return { files, more }
  },
  async show(r, node, path) {
    const rel = (await git(r.dir, ['rev-parse', '--show-prefix']))?.trim() ?? ''
    return git(r.dir, ['show', `${node}:${rel}${path}`])
  }
}

// ---- Mercurial

interface HgLog {
  node: string
  desc: string
  user: string
  date: [number, number]
  parents: string[]
}
function hgRevs(out: string | null): Rev[] {
  if (!out) return []
  try {
    return (JSON.parse(out) as HgLog[]).map((c) => ({
      node: c.node,
      short: shortOf('hg', c.node),
      subject: c.desc.split('\n')[0],
      author: c.user.replace(/\s*<[^>]*>$/, ''),
      date: c.date[0] * 1000,
      parents: c.parents.filter((p) => p !== HG_NULL)
    }))
  } catch {
    return []
  }
}

const hgNodes = async (r: Repo, revset: string): Promise<string[] | null> => {
  const out = await hg(r.dir, ['log', `--rev=${revset}`, '-T', '{node}\\n'])
  return out == null ? null : out.split('\n').filter(Boolean)
}

export const hgAdapter: Adapter = {
  async branch(r) {
    const out = (await hg(r.dir, ['log', '--rev=.', '-T', '{branch}{if(activebookmark, " · {activebookmark}")}']))?.trim()
    return out || null
  },
  async base(r) {
    const node = (await hgNodes(r, 'ancestor(., default)'))?.[0]
    return node ? { ref: 'default', node } : null
  },
  async head(r) {
    const node = (await hgNodes(r, '.'))?.[0]
    return node && node !== HG_NULL ? node : null
  },
  async log(r, limit) {
    return hgRevs(await hg(r.dir, ['log', '--rev=reverse(::.)', '-l', String(limit), '-T', 'json']))
  },
  async commits(r, from, to) {
    const tip = to ?? '.'
    const set = from === HG_NULL ? `::${tip}` : `only(${tip}, ${from})`
    const all = hgRevs(await hg(r.dir, ['log', `--rev=sort(${set}, rev)`, '-T', 'json']))
    return all.slice(-COMMITS_MAX)
  },
  async parent(r, node) {
    return (await hgNodes(r, `p1(${node})`))?.[0] ?? HG_NULL
  },
  async rev(r, text) {
    const nodes = await hgNodes(r, text)
    return nodes && nodes.length === 1 ? nodes[0] : null
  },
  async ancestor(r, a, b) {
    return (await hgNodes(r, `ancestor(${a}, ${b})`))?.[0] ?? null
  },
  async revset(r, text) {
    return hgNodes(r, `sort(${text}, rev)`)
  },
  async diff(r, from, to) {
    const out = await hg(r.dir, ['diff', '--git', '--root', '.', `--rev=${from}`, ...(to ? [`--rev=${to}`] : [])])
    if (out == null) return null
    const files = parseDiff(out)
    let more = 0
    if (!to) {
      // With a pattern, status prints paths relative to the folder it runs in.
      const unknown = ((await hg(r.dir, ['status', '--unknown', '--no-status', '--print0', '.'])) ?? '').split('\0').filter(Boolean)
      for (const p of unknown.slice(0, UNTRACKED_MAX)) files.push(await untrackedFile(r.dir, p))
      more = Math.max(0, unknown.length - UNTRACKED_MAX)
    }
    files.sort((a, b) => a.path.localeCompare(b.path))
    return { files, more }
  },
  async show(r, node, path) {
    return hg(r.dir, ['cat', `--rev=${node}`, '--', path])
  }
}

export const adapterOf = (r: Repo): Adapter => (r.vcs === 'hg' ? hgAdapter : gitAdapter)

// ---- What a typed or clicked range means

function label(vcs: Vcs, kind: ReviewRange['kind'], from: string, to: string | null, commits: Rev[], base?: string): string {
  const s = (n: string): string => shortOf(vcs, n)
  if (kind === 'worktree') return `the working copy against ${base ?? 'its base'} (${s(from)})`
  if (kind === 'commit' && to) return `commit ${s(to)}`
  const n = commits.length
  const span = n ? (n === 1 ? s(commits[0].node) : `${s(commits[0].node)} to ${s(commits[n - 1].node)}`) : 'no commits'
  const count = n === 1 ? '1 commit' : `${n} commits`
  if (kind === 'since') return n ? `${count} since ${span} and the uncommitted changes` : `the uncommitted changes on ${s(from)}`
  if (kind === 'fixes') return `fixes for ${base}: ${n ? `${count} since ${s(from)} and the uncommitted changes` : `the uncommitted changes on ${s(from)}`}`
  return `${count}, ${span}`
}

/**
 * A pick as a range. Clicked commits count from the first one picked; a typed `A..B` is git's: the commits
 * after A up to B, from the point both share. `A..` is everything after A, uncommitted changes included.
 * Throws a message for the picker when the text names nothing.
 */
export async function resolveRange(r: Repo, p: RangePick): Promise<{ range: ReviewRange; commits: Rev[] }> {
  const a = adapterOf(r)
  const make = async (kind: ReviewRange['kind'], from: string, to: string | null, base?: string): Promise<{ range: ReviewRange; commits: Rev[] }> => {
    const commits = await a.commits(r, from, to)
    return { range: { kind, from, to, label: label(r.vcs, kind, from, to, commits, base) }, commits }
  }
  if (p.kind === 'worktree') {
    const b = await a.base(r)
    const head = await a.head(r)
    const from = b?.node ?? head
    if (!from) throw new Error('This repository has no commits yet.')
    return make('worktree', from, null, b?.ref ?? 'its last commit')
  }
  if (p.kind === 'commit') {
    if (!isNode(p.a)) throw new Error('Not a commit.')
    return make('commit', await a.parent(r, p.a), p.a)
  }
  if (p.kind === 'range') {
    if (!isNode(p.a) || !isNode(p.b)) throw new Error('Not a commit.')
    return make('range', await a.parent(r, p.a), p.b)
  }
  if (p.kind === 'since') {
    if (!isNode(p.a)) throw new Error('Not a commit.')
    return make('since', await a.parent(r, p.a), null)
  }
  if (p.kind === 'fixes') {
    // From the head itself: the commits after it, not the head commit as `since` would.
    if (!isNode(p.a) || !/^rv-[0-9a-f]{4}$/.test(String(p.review))) throw new Error('Not a review.')
    const r = await make('fixes', p.a, null, p.review)
    return { ...r, range: { ...r.range, review: p.review } }
  }
  const text = String(p.text ?? '').trim()
  if (!text) throw new Error('Type a revision or a range.')
  if (text.length > 200 || text.startsWith('-') || /[\0-\x1f]/.test(text)) throw new Error('Not a revision.')
  const dots = text.match(/^(.*?)\.\.(.*)$/)
  if (dots && !dots[1].includes(':')) {
    const left = dots[1].trim() || (r.vcs === 'hg' ? '.' : 'HEAD')
    const from = await a.rev(r, left)
    if (!from) throw new Error(`No revision ${left}.`)
    if (!dots[2].trim()) return make('since', from, null)
    const to = await a.rev(r, dots[2].trim())
    if (!to) throw new Error(`No revision ${dots[2].trim()}.`)
    const common = await a.ancestor(r, from, to)
    return make('range', common ?? from, to)
  }
  const one = await a.rev(r, text)
  if (one) return make('commit', await a.parent(r, one), one)
  const set = await a.revset(r, text)
  if (set?.length) return make('range', await a.parent(r, set[0]), set[set.length - 1])
  throw new Error(`No revision ${text}.`)
}

// ---- What Changes shows

/** The diff of a range as Changes. `to` null: the working copy. */
export async function rangeChanges(r: Repo, from: string, to: string | null): Promise<Changes> {
  const a = adapterOf(r)
  const branch = await a.branch(r)
  const base = { ref: to ? shortOf(r.vcs, to) : 'working copy', commit: shortOf(r.vcs, from) }
  const d = await a.diff(r, from, to)
  if (!d) return { root: r.dir, base, branch, files: [], more: 0, error: `${r.vcs} diff failed.` }
  return { root: r.dir, base, branch, files: d.files, more: d.more, error: null }
}

/** The worktree view of a Mercurial repository: the working copy against `ancestor(., default)`. */
export async function hgWorktree(r: Repo): Promise<Changes> {
  const b = await hgAdapter.base(r)
  const from = b?.node ?? (await hgAdapter.head(r)) ?? HG_NULL
  const c = await rangeChanges(r, from, null)
  return { ...c, base: { ref: b?.ref ?? '.', commit: shortOf('hg', from) } }
}

export async function revisions(r: Repo | null, limit = 30): Promise<Revisions> {
  if (!r) return { vcs: null, branch: null, base: null, revs: [], error: 'Not a git or Mercurial repository.' }
  const a = adapterOf(r)
  const [branch, base, revs] = await Promise.all([a.branch(r), a.base(r), a.log(r, limit)])
  return { vcs: r.vcs, branch, base, revs, error: null }
}

/**
 * A file of the working copy as text, `path` relative to r.dir, for finding review comments again. Only files
 * inside the repository (links followed) and not too large; anything else is `other`.
 */
export async function repoText(r: Repo, path: string): Promise<RepoText> {
  if (!path || isAbsolute(path) || path.includes('\0')) return { kind: 'other' }
  const top = await realpath(r.top).catch(() => r.top)
  const real = await realpath(join(r.dir, path)).catch(() => null)
  if (!real) return { kind: 'missing' }
  const rel = relative(top, real)
  if (rel.startsWith('..') || isAbsolute(rel)) return { kind: 'other' }
  const st = await stat(real).catch(() => null)
  if (!st?.isFile() || st.size > FILE_MAX) return { kind: 'other' }
  const bytes = await readFile(real)
  if (bytes.subarray(0, 8000).includes(0)) return { kind: 'other' }
  return { kind: 'text', text: bytes.toString('utf8') }
}
