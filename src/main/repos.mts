// Git repos to offer when a session starts, most recently touched first. They come from the folders in
// config.json `projectRoots`, else from the usual places people keep projects, so a fresh install finds them.
// Also where a session started with "No folder" runs: config.json `noFolderDir`, else the folder they share.
import { statSync } from 'node:fs'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, parse, resolve, sep } from 'node:path'
import type { Folder, NoFolder } from '../../shared/setup.ts'
import { APP_ID } from '../../shared/brand.mts'
import { baseDirs, expandHome as expandHomeDir } from '../../shared/paths.mts'

export const DEFAULT_ROOTS = ['projects', 'work/projects', 'code', 'src', 'dev', 'git', 'repos', 'Projects']

/** The roots to scan: config.json `projectRoots` (`~/` allowed) when it lists any, else the defaults. */
export async function projectRoots(home = homedir(), config = baseDirs(process.env, home).config): Promise<string[]> {
  const raw = await readFile(join(config, APP_ID, 'config.json'), 'utf8').then(JSON.parse, () => null)
  const listed: unknown = raw?.projectRoots
  const roots = Array.isArray(listed) ? listed.filter((r): r is string => typeof r === 'string' && r.trim() !== '') : []
  const all = (roots.length ? roots : DEFAULT_ROOTS).map((r) => expandHome(r, home))
  // Windows file names ignore case, so projects and Projects are one folder there.
  const key = (r: string): string => (process.platform === 'win32' ? r.toLowerCase() : r)
  return all.filter((r, i) => all.findIndex((x) => key(x) === key(r)) === i)
}

/** A path from config.json: `~` and `~/…` expanded, relative ones taken from home. */
export const expandHome = (r: string, home: string): string => resolve(home, expandHomeDir(r, home))

export async function recentRepos(roots?: string[], limit = 14): Promise<string[]> {
  const found = await Promise.all(
    (roots ?? (await projectRoots())).map(async (root) => {
      const names = await readdir(root).catch(() => [] as string[])
      return Promise.all(
        names.map(async (n) => {
          const git = join(root, n, '.git')
          const s = (await stat(join(git, 'index')).catch(() => null)) ?? (await stat(git).catch(() => null))
          return s ? { dir: join(root, n), at: s.mtimeMs } : null
        })
      )
    })
  )
  const seen = new Set<string>()
  return found
    .flat()
    .filter((r): r is { dir: string; at: number } => r != null && !seen.has(r.dir) && !!seen.add(r.dir))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((r) => r.dir)
}

/** Where a folder picker opens: the first project root that exists, else home. */
export async function pickerStart(home = homedir()): Promise<string> {
  for (const r of await projectRoots(home)) if (await stat(r).then((s) => s.isDirectory(), () => false)) return r
  return home
}

/** Every git folder in the roots, most recently touched first. A linked worktree names its main checkout. */
export async function recentFolders(roots?: string[]): Promise<Folder[]> {
  const dirs = await recentRepos(roots, Infinity)
  const real = await Promise.all(dirs.map((d) => realpath(d).catch(() => d)))
  const byReal = new Map(real.map((r, i) => [r, dirs[i]]))
  return Promise.all(
    dirs.map(async (dir) => {
      const main = await worktreeRepo(dir)
      return { dir, repo: main ? (byReal.get(main) ?? main) : null }
    })
  )
}

/**
 * The main checkout of a linked worktree, from its `.git` file: `gitdir:` points into the main repo's
 * `.git/worktrees/<name>`, whose `commondir` leads back to the main `.git`. Null for a main checkout, a
 * submodule (its gitdir has no `commondir`) or anything that is not git.
 */
export async function worktreeRepo(dir: string): Promise<string | null> {
  const dotgit = await readFile(join(dir, '.git'), 'utf8').catch(() => null)
  const gitdir = dotgit?.match(/^gitdir:\s*(.+?)\s*$/m)?.[1]
  if (!gitdir) return null
  const abs = resolve(dir, gitdir)
  const common = await readFile(join(abs, 'commondir'), 'utf8').catch(() => null)
  if (common == null || !common.trim()) return null
  const commonDir = await realpath(resolve(abs, common.trim())).catch(() => null)
  return commonDir && basename(commonDir) === '.git' ? dirname(commonDir) : null
}

/**
 * The folder the given projects share: the deepest folder that holds all of them, if it lies below `home`
 * (home itself does not count). Null for none, or when they only meet at home or above it.
 */
export function commonParent(dirs: string[], home: string): string | null {
  if (!dirs.length) return null
  // The root first (/ or C:\), so folders on two Windows drives share nothing.
  const split = (p: string): string[] => {
    const r = resolve(p)
    const root = parse(r).root
    return [root, ...r.slice(root.length).split(sep).filter(Boolean)]
  }
  let shared = split(dirname(resolve(dirs[0])))
  for (const d of dirs.slice(1)) {
    const parts = split(dirname(resolve(d)))
    let i = 0
    while (i < shared.length && i < parts.length && shared[i] === parts[i]) i++
    shared = shared.slice(0, i)
  }
  const h = split(home)
  const below = shared.length > h.length && h.every((p, i) => shared[i] === p)
  return below ? join(...shared) : null
}

/** Where "No folder" runs by default: the folder the repos found share, else ~/projects if it exists, else home. */
export function defaultNoFolder(repos: string[], home: string, isDir: (p: string) => boolean): string {
  const shared = commonParent(repos, home)
  if (shared) return shared
  const projects = join(home, 'projects')
  return isDir(projects) ? projects : home
}

/** config.json `noFolderDir` (`~/` allowed), the default, and the folder a "No folder" session runs in. */
export async function noFolder(home = homedir(), config = baseDirs(process.env, home).config): Promise<NoFolder> {
  const raw = await readFile(join(config, APP_ID, 'config.json'), 'utf8').then(JSON.parse, () => null)
  const set: unknown = raw?.noFolderDir
  const custom = typeof set === 'string' && set.trim() ? expandHome(set.trim(), home) : null
  const repos = await recentRepos(await projectRoots(home, config), Infinity)
  const auto = defaultNoFolder(repos, home, (p) => statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false)
  const there = custom ? await stat(custom).then((s) => s.isDirectory(), () => false) : false
  return { path: custom && there ? custom : auto, custom, auto, missing: !!custom && !there }
}
