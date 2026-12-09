// Which version control a folder is under: the nearest `.git` or `.hg` upwards. Used by main (Changes) and the
// daemon (whether a ticket gets a git worktree). It reads the file system, so the renderer must not import it.
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Vcs } from './review.mts'

export interface VcsRoot {
  vcs: Vcs
  /** The repository's top folder. */
  top: string
}

const exists = (p: string): Promise<boolean> => stat(p).then(
  () => true,
  () => false
)

/** The nearest `.git` (a folder, or a linked worktree's file) or `.hg` upwards; null outside both. */
export async function findVcsRoot(dir: string): Promise<VcsRoot | null> {
  for (let d = dir; ; d = dirname(d)) {
    if (await exists(join(d, '.git'))) return { vcs: 'git', top: d }
    if (await exists(join(d, '.hg'))) return { vcs: 'hg', top: d }
    if (dirname(d) === d) return null
  }
}
