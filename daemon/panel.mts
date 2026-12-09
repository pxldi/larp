// show_in_panel's checks against the disk, for the wusel MCP server: the file exists, the lines are in it, the
// repository is one. The card itself is built by the app from the call (shared/panel.mts).
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { type PanelResult, type PanelShow, linesLabel } from '../shared/panel.mts'
import type { Session } from '../shared/protocol.ts'

const exists = (p: string): Promise<boolean> => stat(p).then(
  () => true,
  () => false
)

/** `~` is home; a relative path is taken from `from`. */
export function expand(p: string, from: string, home = homedir()): string {
  if (p === '~' || p.startsWith('~/')) return normalize(home + p.slice(1))
  return isAbsolute(p) ? normalize(p) : resolve(from, p)
}

/**
 * The repository a folder is in: the nearest `.git` or `.hg` upwards. The same walk as findRepo in
 * src/main/vcs.mts, which Changes uses (test/panel.test.mts holds the two together); the daemon does not load
 * the app's code.
 */
export async function repoTop(dir: string): Promise<{ vcs: 'git' | 'hg'; top: string } | null> {
  for (let d = dir; ; d = dirname(d)) {
    if (await exists(join(d, '.git'))) return { vcs: 'git', top: d }
    if (await exists(join(d, '.hg'))) return { vcs: 'hg', top: d }
    if (dirname(d) === d) return null
  }
}

/** The session's folders, where a relative path is looked for: where it works now first. */
export const foldersOf = (s: Pick<Session, 'dir' | 'cwd' | 'worktree'>): string[] => [...new Set([s.cwd, s.worktree?.path, s.dir].filter((d): d is string => !!d))]

/** Files above this size are not read to count their lines. */
const COUNT_MAX = 2_000_000

/**
 * Check a show_in_panel target against the disk and say what the card opens.
 * - file: a relative path must exist in one of the session's folders; an absolute or `~` path must exist
 *   anywhere. A folder is refused. Lines must lie in the file.
 * - changes: `repo` may be any folder in a git or Mercurial repository; the card opens its top. Without it the
 *   session's own repository. The range is resolved when the card is clicked, as the range picker does.
 * - task: `find` says whether the session has a task by that id.
 */
export async function checkTarget(
  s: Pick<Session, 'dir' | 'cwd' | 'worktree'>,
  show: PanelShow,
  find: (id: string) => Promise<{ id: string; name: string } | null>,
  home = homedir()
): Promise<PanelResult & Record<string, unknown>> {
  const t = show.target
  switch (t.kind) {
    case 'file': {
      const rel = !(isAbsolute(t.path) || t.path === '~' || t.path.startsWith('~/'))
      const tries = rel ? foldersOf(s).map((d) => expand(t.path, d, home)) : [expand(t.path, '/', home)]
      let path: string | null = null
      for (const p of tries)
        if (await exists(p)) {
          path = p
          break
        }
      if (!path) throw new Error(rel ? `no file ${t.path} in this session's folder (${foldersOf(s).join(', ')})` : `no file ${t.path}`)
      const st = await stat(path)
      if (st.isDirectory()) throw new Error(`${t.path} is a folder; show a file in it`)
      if (!st.isFile()) throw new Error(`${t.path} is not a regular file`)
      const last = t.end ?? t.line
      if (last != null && st.size <= COUNT_MAX) {
        const bytes = await readFile(path)
        if (!bytes.subarray(0, 8000).includes(0)) {
          const lines = bytes.toString('utf8').replace(/\n$/, '').split('\n').length
          if (last > lines) throw new Error(`${t.path} has ${lines} lines; line ${last} is past its end`)
        }
      }
      return { card: 'file', path, lines: linesLabel(t.line, t.end).slice(1) || undefined }
    }
    case 'changes': {
      const own = await repoTop(s.worktree?.path ?? s.dir)
      if (!t.repo) {
        if (!own) throw new Error("this session's folder is not in a git or Mercurial repository; pass repo")
        return { card: 'changes', repo: own.top, vcs: own.vcs, own: true, range: t.range ?? 'working copy' }
      }
      const dir = expand(t.repo, s.cwd ?? s.dir, home)
      const st = await stat(dir).catch(() => null)
      if (!st?.isDirectory()) throw new Error(`repo ${t.repo} is not a folder`)
      const r = await repoTop(dir)
      if (!r) throw new Error(`repo ${t.repo} is not in a git or Mercurial repository`)
      return { card: 'changes', repo: r.top, vcs: r.vcs, own: r.top === own?.top, range: t.range ?? 'working copy' }
    }
    case 'url':
      return { card: 'url', url: t.url }
    case 'task': {
      const found = await find(t.task)
      if (!found) throw new Error(`this session has no background task, subagent or helper with the id ${t.task}`)
      return { card: 'task', task: found.id, name: found.name }
    }
  }
}
