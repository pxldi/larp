// The side panel's file reads and git diffs, in the main process. The renderer names a session and a path;
// this module decides whether that path may be read: inside the session's folder, or a file the session's
// chat mentioned. No electron import, so node --test loads it.
import { execFile } from 'node:child_process'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { type Changes, type DiffFile, type FileView, IMAGE_MIME, kindOf, mentionedPaths, parseDiff } from '../../shared/files.mts'
import { buildIndex, childrenOf, type DirIndex, filterPaths, type FindResult, type Mark, parseStatus, type TreeData, type TreeEntry } from '../../shared/tree.mts'

/** Text above this shows as "too large"; the reader is for reading, not for logs of gigabytes. */
export const TEXT_MAX = 2_000_000
export const IMAGE_MAX = 20_000_000
/** Untracked files the Changes view diffs; the rest are counted. */
export const UNTRACKED_MAX = 60

/** The reference's path made absolute: `~` is home, a relative path is taken from `cwd`. */
export function absolutePath(path: string, cwd: string, home: string): string {
  const p = path.startsWith('file://') ? decodeURIComponent(path.slice('file://'.length)) : path
  if (p === '~' || p.startsWith('~/')) return normalize(home + p.slice(1))
  return isAbsolute(p) ? normalize(p) : resolve(cwd, p)
}

/** Whether `path` lies in `root` or is `root`. Both absolute and resolved (realpath). */
export function inside(root: string, path: string): boolean {
  const r = relative(root, path)
  return r === '' || (r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r))
}

/**
 * The paths each session's chat mentioned, made absolute against its folders. Main sees every transcript
 * item on its way to the window; a file outside the session's folder opens only when it is in here.
 */
export class Mentions {
  private by = new Map<string, Set<string>>()

  note(session: string, item: { k: string; text?: unknown; args?: unknown }, bases: string[], home: string): void {
    const paths = mentionedPaths(item)
    if (!paths.length) return
    let set = this.by.get(session)
    if (!set) this.by.set(session, (set = new Set()))
    for (const p of paths) for (const b of bases) set.add(absolutePath(p, b, home))
  }

  has(session: string, abs: string): boolean {
    return this.by.get(session)?.has(abs) ?? false
  }

  forget(session: string): void {
    this.by.delete(session)
  }
}

/** Where a session's files are. `roots`: its folders (dir, worktree); `cwd`: where relative paths start. */
export interface Where {
  roots: string[]
  cwd: string
  home: string
  /** Whether the chat mentioned this absolute path. */
  mentioned: (abs: string) => boolean
}

const realOr = (p: string): Promise<string | null> => realpath(p).catch(() => null)

/** Resolve a reference and check it. Relative paths try the cwd first, then each root. */
export async function locate(w: Where, ref: string): Promise<{ abs: string; real: string | null; rel: string | null; ok: boolean }> {
  const bases = [w.cwd, ...w.roots.filter((r) => r !== w.cwd)]
  const tries = isAbsolute(ref) || ref.startsWith('~') || ref.startsWith('file://') ? [absolutePath(ref, w.cwd, w.home)] : bases.map((b) => absolutePath(ref, b, w.home))
  let abs = tries[0]
  let real: string | null = null
  for (const t of tries) {
    real = await realOr(t)
    if (real) {
      abs = t
      break
    }
  }
  const roots = (await Promise.all(w.roots.map(realOr))).filter((r): r is string => !!r)
  // A path that does not exist is judged as written, so a missing file still says "outside" or "missing".
  const target = real ?? abs
  const root = roots.find((r) => inside(r, target))
  if (root) return { abs, real, rel: relative(root, target) || '.', ok: true }
  return { abs, real, rel: null, ok: w.mentioned(abs) || (!!real && w.mentioned(real)) }
}

export async function readRef(w: Where, ref: string): Promise<FileView> {
  const at = await locate(w, ref)
  const path = at.real ?? at.abs
  if (!at.ok) return { kind: 'refused', path, rel: null, reason: 'This file is outside the session’s folder and its chat does not mention it.' }
  if (!at.real) return { kind: 'missing', path, rel: at.rel, reason: 'No such file.' }
  const st = await stat(at.real).catch(() => null)
  if (!st) return { kind: 'missing', path, rel: at.rel, reason: 'No such file.' }
  const base = { path, rel: at.rel, size: st.size, mtime: st.mtimeMs }
  if (st.isDirectory()) return { kind: 'dir', ...base }
  if (!st.isFile()) return { kind: 'refused', path, rel: at.rel, reason: 'Not a regular file.' }
  if (kindOf(path) === 'image') {
    if (st.size > IMAGE_MAX) return { kind: 'too-large', ...base }
    const ext = path.split('.').pop()!.toLowerCase()
    const bytes = await readFile(at.real)
    return { kind: 'image', ...base, url: `data:${IMAGE_MIME[ext] ?? 'application/octet-stream'};base64,${bytes.toString('base64')}` }
  }
  if (st.size > TEXT_MAX) return { kind: 'too-large', ...base }
  const bytes = await readFile(at.real)
  if (bytes.subarray(0, 8000).includes(0)) return { kind: 'binary', ...base }
  return { kind: 'text', ...base, text: bytes.toString('utf8') }
}

// ---- git

/**
 * Read-only git: no optional locks (a background `git status` must never take index.lock under the session's
 * own commit), no external diff or textconv drivers, paths unquoted.
 */
function git(cwd: string, args: string[], anyExit = false): Promise<string | null> {
  return new Promise((ok) => {
    execFile(
      'git',
      ['-c', 'core.quotePath=false', ...args],
      {
        cwd,
        timeout: 15_000,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
      },
      (err, out) => ok(err && !(anyExit && out) ? null : out)
    )
  })
}

const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M']

/** The branch the work started from: origin's default branch, else a local main or master. */
async function baseRef(top: string): Promise<string | null> {
  const head = (await git(top, ['rev-parse', '--abbrev-ref', 'origin/HEAD']))?.trim()
  if (head && head !== 'origin/HEAD') return head
  for (const r of ['origin/main', 'origin/master', 'main', 'master'])
    if (await git(top, ['rev-parse', '--verify', '--quiet', `${r}^{commit}`])) return r
  return null
}

/**
 * What a session changed in its folder: the working tree against the point its branch left the base branch
 * (merge-base), so commits and uncommitted edits both show, and untracked files as added. A session in a
 * subfolder of a repository sees the changes in that subfolder, with paths relative to it (`--relative`).
 */
export async function changes(dir: string): Promise<Changes> {
  const top = (await git(dir, ['rev-parse', '--show-toplevel']))?.trim()
  if (!top) return { root: null, base: null, branch: null, files: [], more: 0, error: 'Not a git repository.' }
  const branch = (await git(top, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() || null
  const ref = await baseRef(top)
  const mb = ref ? (await git(top, ['merge-base', 'HEAD', ref]))?.trim() : null
  const head = (await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']))?.trim() || null
  const commit = mb || head
  const out = commit ? await git(dir, [...DIFF, '--relative', commit, '--', '.']) : ''
  if (out == null) return { root: dir, base: null, branch, files: [], more: 0, error: 'git diff failed.' }
  const files: DiffFile[] = parseDiff(out)
  // ls-files lists what is under its working directory, relative to it.
  const untracked = ((await git(dir, ['ls-files', '--others', '--exclude-standard', '-z'])) ?? '').split('\0').filter(Boolean)
  for (const p of untracked.slice(0, UNTRACKED_MAX)) {
    // --no-index exits 1 when the files differ, which they always do.
    const d = await git(dir, [...DIFF, '--no-index', '--', '/dev/null', p], true)
    const f = d ? parseDiff(d)[0] : undefined
    files.push(f ? { ...f, path: p, status: 'added', untracked: true } : { path: p, oldPath: null, status: 'added', binary: false, untracked: true, added: 0, removed: 0, hunks: [] })
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  const base = commit ? { ref: mb ? ref! : 'HEAD', commit: commit.slice(0, 7) } : null
  return { root: dir, base, branch, files, more: Math.max(0, untracked.length - UNTRACKED_MAX), error: null }
}

// ---- The editor

/**
 * How to open a file at a line. `WUSEL_EDITOR` is a command with `{file}` and `{line}` (`code -g {file}:{line}`);
 * otherwise the desktop's default text editor when wusel knows its line flag; otherwise null (open the file
 * with the desktop's default app, without a line).
 */
export function editorCommand(file: string, line: number | null, env: NodeJS.ProcessEnv, desktop: string | null): { cmd: string; args: string[] } | null {
  const n = String(line ?? 1)
  const tpl = env.WUSEL_EDITOR?.trim()
  if (tpl) {
    const parts = tpl.split(/\s+/)
    const args = parts.slice(1).map((a) => a.replaceAll('{file}', file).replaceAll('{line}', n))
    if (!parts.slice(1).some((a) => a.includes('{file}'))) args.push(file)
    return { cmd: parts[0], args }
  }
  const d = (desktop ?? '').toLowerCase()
  if (d.includes('kate')) return { cmd: 'kate', args: ['--line', n, file] }
  if (d.includes('kwrite')) return { cmd: 'kwrite', args: ['--line', n, file] }
  if (/(^|[.-])code(-oss)?\.desktop$|vscodium/.test(d)) return { cmd: d.includes('codium') ? 'codium' : 'code', args: ['-g', `${file}:${n}`] }
  if (d.includes('zed')) return { cmd: 'zed', args: [`${file}:${n}`] }
  if (d.includes('sublime')) return { cmd: 'subl', args: [`${file}:${n}`] }
  if (d.includes('gnome-text-editor')) return { cmd: 'gnome-text-editor', args: [`+${n}`, file] }
  return null
}

/** The desktop's default app for plain text (`org.kde.kate.desktop`), or null. */
export function defaultTextApp(): Promise<string | null> {
  return new Promise((ok) => execFile('xdg-mime', ['query', 'default', 'text/plain'], { timeout: 3000 }, (err, out) => ok(err ? null : out.trim() || null)))
}

// ---- The file explorer

/** Files the explorer lists at most; a folder with more (an unignored build output) is cut off. */
export const TREE_MAX = 200_000

interface Snapshot {
  root: string
  git: boolean
  paths: string[]
  index: DirIndex
  marks: Record<string, Mark>
  /** What the file list depends on: HEAD and the paths git sees as added, deleted or untracked. */
  key: string
  truncated: boolean
  error: string | null
  /** When it was made (ms). */
  at: number
  /** Each folder's entries in order, filled as folders are asked for. */
  sorted: Map<string, TreeEntry[] | null>
}

/** How often a folder outside git is walked again at most. */
export const WALK_MS = 15_000

/** Every file under `root` without git: a walk that skips `.git` and stops at `max` files. */
async function walk(root: string, max: number): Promise<{ paths: string[]; truncated: boolean }> {
  const paths: string[] = []
  const queue = ['']
  while (queue.length) {
    const dir = queue.shift()!
    const ents = await readdir(dir ? join(root, dir) : root, { withFileTypes: true }).catch(() => [])
    for (const e of ents) {
      const p = dir ? `${dir}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (e.name !== '.git') queue.push(p)
      } else if (paths.push(p) >= max) return { paths, truncated: true }
    }
  }
  return { paths, truncated: false }
}

/** The status marks and what the file list depends on, for a folder in a git repository. */
async function gitState(root: string): Promise<{ marks: Record<string, Mark>; key: string } | null> {
  const prefix = await git(root, ['rev-parse', '--show-prefix'])
  if (prefix == null) return null
  const out = (await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'])) ?? ''
  const marks = parseStatus(out, prefix.trim())
  const head = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']))?.trim() ?? ''
  // A modified file does not change the list, so it is left out of the key and does not cost a new ls-files.
  const listed = Object.entries(marks)
    .filter(([, m]) => m !== 'modified')
    .map(([p, m]) => `${m[0]}${p}`)
    .sort()
  return { marks, key: `${head}\0${listed.join('\0')}` }
}

/**
 * Each session's file list, kept in main. The renderer names folders and gets their entries, so it can only see
 * what git lists in the session's folder (tracked and untracked files, `.gitignore` respected, no `.git`), or
 * outside git what a walk of the folder finds. Reading a file still goes through readRef.
 */
export class Trees {
  private snaps = new Map<string, Snapshot>()
  private busy = new Map<string, Promise<Snapshot>>()

  /** The session's snapshot: the cached one unless `fresh`, else a new one (one build at a time per session). */
  private async snapshot(session: string, root: string, fresh: boolean): Promise<Snapshot> {
    const cur = this.snaps.get(session)
    // Outside git a fresh list is a walk of the whole folder; while the session works that would run every
    // tick, so it runs at most every WALK_MS.
    if (cur && cur.root === root && (!fresh || (!cur.git && Date.now() - cur.at < WALK_MS))) return cur
    const run = this.busy.get(session)
    if (run) return run
    const p = this.build(root, cur?.root === root ? cur : undefined).finally(() => this.busy.delete(session))
    this.busy.set(session, p)
    const snap = await p
    this.snaps.set(session, snap)
    return snap
  }

  private async build(root: string, prev: Snapshot | undefined): Promise<Snapshot> {
    const st = await gitState(root)
    if (!st) {
      const { paths, truncated } = await walk(root, TREE_MAX)
      return { root, git: false, paths, index: buildIndex(paths), marks: {}, key: '', truncated, error: null, at: Date.now(), sorted: new Map() }
    }
    if (prev?.git && prev.key === st.key) return { ...prev, marks: st.marks, at: Date.now() }
    const out = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    if (out == null) return { root, git: true, paths: [], index: buildIndex([]), marks: st.marks, key: '', truncated: false, error: 'git ls-files failed.', at: Date.now(), sorted: new Map() }
    const set = new Set(out.split('\0').filter(Boolean))
    // A staged deletion is gone from the index too; list it so its mark has a row.
    for (const [p, m] of Object.entries(st.marks)) if (m === 'deleted') set.add(p)
    const truncated = set.size > TREE_MAX
    const paths = truncated ? [...set].slice(0, TREE_MAX) : [...set]
    return { root, git: true, paths, index: buildIndex(paths), marks: st.marks, key: st.key, truncated, error: null, at: Date.now(), sorted: new Map() }
  }

  /** The entries of `dirs` (relative, `''` is the root). `fresh` runs git again; otherwise the last list is used. */
  async tree(session: string, root: string, dirs: string[], fresh: boolean): Promise<TreeData> {
    const snap = await this.snapshot(session, root, fresh)
    const children: Record<string, TreeEntry[]> = {}
    for (const d of dirs) {
      // Sorted once per list: a tick with every folder open asks for all of them every 3 s.
      let c = snap.sorted.get(String(d))
      if (c === undefined) snap.sorted.set(String(d), (c = childrenOf(snap.index, String(d))))
      if (c) children[d] = c
    }
    return { root: snap.root, git: snap.git, children, marks: snap.marks, truncated: snap.truncated, error: snap.error }
  }

  /** The files whose path matches the query, best first. */
  async find(session: string, root: string, query: string, limit: number): Promise<FindResult> {
    const snap = await this.snapshot(session, root, false)
    return filterPaths(snap.paths, String(query).slice(0, 200), Math.max(1, Math.min(2000, limit | 0)))
  }

  forget(session: string): void {
    this.snaps.delete(session)
  }
}
