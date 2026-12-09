// The repositories the Changes tab can switch to for a session: its own folder, the folders Claude Code may
// use besides it (permissions.additionalDirectories in its settings), and the git and hg repositories in the
// project roots. Read only. No electron import, so node --test loads it.
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import type { RepoChoice } from '../../shared/files.mts'
import { projectRoots } from './repos.mts'
import { findRepo } from '../../shared/vcs.mts'

/** Claude Code's extra folders for a project: its project settings, local settings and the user's settings. */
export async function additionalDirs(dir: string, configDir: string | null, home = homedir()): Promise<string[]> {
  const files = [join(dir, '.claude', 'settings.json'), join(dir, '.claude', 'settings.local.json'), join(configDir ?? join(home, '.claude'), 'settings.json')]
  const out: string[] = []
  for (const f of files) {
    const raw = await readFile(f, 'utf8').then(JSON.parse, () => null)
    const list: unknown = raw?.permissions?.additionalDirectories
    if (!Array.isArray(list)) continue
    for (const d of list) {
      if (typeof d !== 'string' || !d.trim()) continue
      out.push(d === '~' ? home : d.startsWith('~/') ? join(home, d.slice(2)) : resolve(dir, d))
    }
  }
  return [...new Set(out)]
}

/** The git and hg repositories right below the project roots, most recently touched first. */
export async function projectRepos(roots: string[], limit = 20): Promise<string[]> {
  const found = await Promise.all(
    roots.map(async (root) => {
      const names = await readdir(root).catch(() => [] as string[])
      return Promise.all(
        names.map(async (n) => {
          const d = join(root, n)
          const s =
            (await stat(join(d, '.git', 'index')).catch(() => null)) ??
            (await stat(join(d, '.git')).catch(() => null)) ??
            (await stat(join(d, '.hg', 'dirstate')).catch(() => null)) ??
            (await stat(join(d, '.hg')).catch(() => null))
          return s ? { dir: d, at: s.mtimeMs } : null
        })
      )
    })
  )
  return found
    .flat()
    .filter((r): r is { dir: string; at: number } => r != null)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((r) => r.dir)
}

export interface ChoiceSource {
  /** The folder the session works in (its worktree, else its folder). */
  dir: string
  /** Other folders of the session itself: its folder when it works in a worktree, its current folder. */
  more: (string | null | undefined)[]
  configDir: string | null
  /** Where projects live; config.json `projectRoots` when left out. */
  roots?: string[]
  home?: string
}

/** The choices, each repository once (by its top folder), the session's own first. */
export async function repoChoices(src: ChoiceSource): Promise<RepoChoice[]> {
  const home = src.home ?? homedir()
  const [added, projects] = await Promise.all([additionalDirs(src.dir, src.configDir, home), src.roots ? projectRepos(src.roots) : projectRoots(home).then((r) => projectRepos(r))])
  const out: RepoChoice[] = []
  const seen = new Set<string>()
  const add = async (dir: string | null | undefined, from: RepoChoice['from']): Promise<void> => {
    if (!dir || !isAbsolute(dir)) return
    const r = await findRepo(dir)
    if (!r) return
    const top = await realpath(r.top).catch(() => r.top)
    if (seen.has(top)) return
    seen.add(top)
    // The session's own folder may sit below its repository's top: Changes diffs that folder.
    const at = from === 'session' ? dir : r.top
    out.push({ dir: at, vcs: r.vcs, name: from === 'session' && at !== r.top ? `${basename(r.top)}/${relative(r.top, at)}` : basename(r.top), from })
  }
  await add(src.dir, 'session')
  for (const d of src.more) await add(d, 'session')
  for (const d of added) await add(d, 'added')
  for (const d of projects) await add(d, 'project')
  return out
}

/** A folder the renderer names as a repository root: absolute, a directory, inside a git or hg repository. */
export async function checkRoot(root: unknown): Promise<string> {
  if (typeof root !== 'string' || !isAbsolute(root) || root.length > 4096 || /[\0\n]/.test(root)) throw new Error('Not a folder.')
  if (!(await stat(root).then((s) => s.isDirectory(), () => false))) throw new Error('Not a folder.')
  return root
}
