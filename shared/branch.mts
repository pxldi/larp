// Branch names for ticket work, as the team writes them: <type>/<key>-<short-description>.

/** feat/proj-123-fix-login-redirect from a key and a ticket title. */
export function branchName(key: string, title?: string | null): string {
  const slug = (title ?? '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 5)
    .join('-')
  return `feat/${key.toLowerCase()}${slug ? `-${slug}` : ''}`.slice(0, 72).replace(/-+$/, '')
}

/** Why a ticket session that asked for its own worktree runs in its folder: an hg repo, or no repository at all. */
export type NoWorktree = 'hg' | 'none'

/** The one line the app shows when a ticket session runs without its own worktree. */
export function noWorktreeLine(why: NoWorktree): string {
  return why === 'hg' ? 'No worktree: hg repo, the session runs in the repo' : 'No worktree: not a repository, the session runs in the folder'
}
