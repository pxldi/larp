// The side panel's file explorer as data: a session's file list as folders, git status marks and their roll-up
// to folders, the rows a tree shows, and the name filter. Pure, so node --test runs it; main builds the index
// with it and the renderer draws the rows. No node: imports.

/** How git sees a file. Folders take the strongest mark among the files under them. */
export type Mark = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'

/** Strongest first: a folder with a modified and an untracked file shows as modified. */
export const MARK_ORDER: Mark[] = ['modified', 'deleted', 'renamed', 'added', 'untracked']

export interface TreeEntry {
  name: string
  /** Relative to the tree's root, `/`-separated. */
  path: string
  dir: boolean
}

/**
 * `git status --porcelain=v1 -z` as marks. Porcelain paths are relative to the repository's top, so `prefix`
 * (`git rev-parse --show-prefix`, `sub/dir/` or empty) is cut off; paths outside it are dropped. A rename's
 * record is followed by the old path, which is skipped: it no longer exists.
 */
export function parseStatus(out: string, prefix = ''): Record<string, Mark> {
  const marks: Record<string, Mark> = {}
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]
    if (e.length < 4) continue
    const x = e[0]
    const y = e[1]
    const full = e.slice(3)
    if (x === 'R' || x === 'C') i++
    if (prefix && !full.startsWith(prefix)) continue
    const path = full.slice(prefix.length)
    if (!path) continue
    marks[path] =
      x === '?' ? 'untracked' : x === 'R' ? 'renamed' : x === 'C' || x === 'A' ? 'added' : x === 'D' || y === 'D' ? 'deleted' : 'modified'
  }
  return marks
}

/** The marks of the folders: each folder (`''` is the root) takes the strongest mark of the files below it. */
export function rollUp(marks: Record<string, Mark>): Map<string, Mark> {
  const out = new Map<string, Mark>()
  for (const [path, m] of Object.entries(marks)) {
    const rank = MARK_ORDER.indexOf(m)
    let dir = path
    for (;;) {
      const slash = dir.lastIndexOf('/')
      dir = slash < 0 ? '' : dir.slice(0, slash)
      const cur = out.get(dir)
      // Every ancestor above already holds this mark or a stronger one, so the walk can stop.
      if (cur !== undefined && MARK_ORDER.indexOf(cur) <= rank) break
      out.set(dir, m)
      if (!dir) break
    }
  }
  return out
}

// ---- The index: every file, grouped by folder

export interface DirIndex {
  dirs: Map<string, Set<string>>
  files: Map<string, Set<string>>
}

export function buildIndex(paths: Iterable<string>): DirIndex {
  const dirs = new Map<string, Set<string>>([['', new Set()]])
  const files = new Map<string, Set<string>>()
  const add = (m: Map<string, Set<string>>, k: string, v: string): void => {
    let s = m.get(k)
    if (!s) m.set(k, (s = new Set()))
    s.add(v)
  }
  for (const p of paths) {
    if (!p || p.endsWith('/')) continue
    let slash = p.lastIndexOf('/')
    add(files, slash < 0 ? '' : p.slice(0, slash), slash < 0 ? p : p.slice(slash + 1))
    // Register each folder in its parent, up to the first folder already known.
    let dir = slash < 0 ? '' : p.slice(0, slash)
    while (dir) {
      slash = dir.lastIndexOf('/')
      const parent = slash < 0 ? '' : dir.slice(0, slash)
      const name = slash < 0 ? dir : dir.slice(slash + 1)
      // Known when its parent lists it already; then so does every folder above.
      if (dirs.get(parent)?.has(name)) break
      if (!dirs.has(dir)) dirs.set(dir, new Set())
      add(dirs, parent, name)
      dir = parent
    }
  }
  return { dirs, files }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const byName = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)

/** A folder's entries: folders first, then files, each in natural order (`a2` before `a10`). Null if no such folder. */
export function childrenOf(index: DirIndex, dir: string): TreeEntry[] | null {
  const ds = index.dirs.get(dir)
  return ds ? entriesOf(dir, ds, index.files.get(dir) ?? []) : null
}

/** A folder's entries from the names of its folders and files, in the explorer's order (see childrenOf). */
export function entriesOf(dir: string, dirs: Iterable<string>, files: Iterable<string>): TreeEntry[] {
  const at = (name: string): string => (dir ? `${dir}/${name}` : name)
  return [
    ...[...dirs].sort(byName).map((name) => ({ name, path: at(name), dir: true })),
    ...[...files].sort(byName).map((name) => ({ name, path: at(name), dir: false }))
  ]
}

// ---- Rows

export interface TreeRow extends TreeEntry {
  depth: number
  open: boolean
  /** An open folder whose entries have not arrived yet. */
  loading: boolean
}

/** The rows of the tree: the root's entries, and below each open folder its own, depth first. */
export function visibleRows(children: (dir: string) => TreeEntry[] | undefined, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number): void => {
    for (const e of children(dir) ?? []) {
      const isOpen = e.dir && open.has(e.path)
      const kids = isOpen ? children(e.path) : undefined
      rows.push({ ...e, depth, open: isOpen, loading: isOpen && !kids })
      if (kids) walk(e.path, depth + 1)
    }
  }
  walk('', 0)
  return rows
}

/** The folders that contain `path`, from the top: `a/b/c.ts` → `a`, `a/b`. */
export function ancestors(path: string): string[] {
  const parts = path.split('/')
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
}

// ---- The name filter

export interface Hit {
  path: string
  /** Indexes into `path` of the matched characters, for highlighting. */
  at: number[]
  score: number
}

const isStart = (s: string, i: number): boolean => {
  if (i === 0) return true
  const p = s[i - 1]
  if (p === '/' || p === '_' || p === '-' || p === '.' || p === ' ') return true
  // camelCase: a capital after a lower-case letter.
  return s[i] !== s[i].toLowerCase() && p === p.toLowerCase() && p !== p.toUpperCase()
}

/** Whether `q` from `qi` on appears in order in `s` from `from` on. */
function fits(s: string, q: string, qi: number, from: number): boolean {
  let i = from
  for (let k = qi; k < q.length; k++) {
    i = s.indexOf(q[k], i)
    if (i < 0) return false
    i++
  }
  return true
}

/**
 * How well a path matches a fuzzy query, or null. The query's characters must appear in order, case ignored.
 * Without a `/` in the query the file name is tried first, and a match there ranks above one across folders.
 * Spaces in the query are ignored.
 */
export function fuzzy(query: string, path: string): Hit | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return { path, at: [], score: 0 }
  const lower = path.toLowerCase()
  const slash = path.lastIndexOf('/')
  const nameStart = slash + 1
  const tryFrom = (from: number): { at: number[]; score: number } | null => {
    // A run of the whole query: the best case.
    const sub = lower.indexOf(q, from)
    if (sub >= 0) {
      const at = Array.from(q, (_, k) => sub + k)
      return { at, score: 10 * q.length + (isStart(path, sub) ? 15 : 0) + (sub === nameStart ? 10 : 0) }
    }
    const at: number[] = []
    let score = 0
    let i = from
    for (let qi = 0; qi < q.length; qi++) {
      const ch = q[qi]
      let j = lower.indexOf(ch, i)
      if (j < 0) return null
      const prev = at[at.length - 1]
      // Unless the next occurrence continues a run or starts a word, jump to the next one that starts a word,
      // as long as the rest of the query still fits after it.
      if (!(prev !== undefined && j === prev + 1) && !isStart(path, j)) {
        for (let k = lower.indexOf(ch, j + 1); k >= 0; k = lower.indexOf(ch, k + 1)) {
          if (!isStart(path, k)) continue
          if (fits(lower, q, qi + 1, k + 1)) j = k
          break
        }
      }
      score += 1 + (prev !== undefined && j === prev + 1 ? 5 : 0) + (isStart(path, j) ? 4 : 0)
      at.push(j)
      i = j + 1
    }
    return { at, score }
  }
  const inName = q.includes('/') ? null : tryFrom(nameStart)
  const m = inName ? { at: inName.at, score: inName.score + 50 } : tryFrom(0)
  if (!m) return null
  // Shorter and shallower paths first among equals.
  return { path, at: m.at, score: m.score - path.length / 100 }
}

/** The best `limit` matches of the query among `paths`, best first, and how many matched in all. */
export function filterPaths(paths: readonly string[], query: string, limit = 500): { hits: Hit[]; total: number } {
  const hits: Hit[] = []
  for (const p of paths) {
    const h = fuzzy(query, p)
    if (h) hits.push(h)
  }
  hits.sort((a, b) => b.score - a.score || a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
  return { hits: hits.slice(0, limit), total: hits.length }
}

// ---- Between main and the renderer (window.files)

export interface TreeData {
  /** The folder the paths are relative to (absolute), or null when the session is unknown or gone. */
  root: string | null
  git: boolean
  /** The entries of each folder asked for that exists. */
  children: Record<string, TreeEntry[]>
  /** Files git sees as changed against HEAD, by path. Empty outside git. */
  marks: Record<string, Mark>
  /** More files than the explorer lists (in git), or a folder with more entries than it lists (outside git). */
  truncated: boolean
  error: string | null
}

export interface FindResult {
  hits: Hit[]
  total: number
  /** Outside git: the search stopped early (time or count), so there may be more matches. */
  partial?: boolean
}
