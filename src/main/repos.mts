// Git repos to offer when a session starts, most recently touched first. They come from the folders in
// config.json `projectRoots`, else from the usual places people keep projects, so a fresh install finds them.
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const DEFAULT_ROOTS = ['projects', 'work/projects', 'code', 'src', 'dev', 'git', 'repos', 'Projects']

/** The roots to scan: config.json `projectRoots` (`~/` allowed) when it lists any, else the defaults. */
export async function projectRoots(home = homedir(), config = process.env.XDG_CONFIG_HOME ?? join(home, '.config')): Promise<string[]> {
  const raw = await readFile(join(config, 'wusel/config.json'), 'utf8').then(JSON.parse, () => null)
  const listed: unknown = raw?.projectRoots
  const roots = Array.isArray(listed) ? listed.filter((r): r is string => typeof r === 'string' && r.trim() !== '') : []
  const expand = (r: string): string => (r === '~' ? home : r.startsWith('~/') ? join(home, r.slice(2)) : resolve(home, r))
  return [...new Set((roots.length ? roots : DEFAULT_ROOTS).map(expand))]
}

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
