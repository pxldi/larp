// Which repo a ticket's session starts in. wusel remembers the folder per ticket, per epic and per project
// (the key's prefix), so tickets of one board keep landing in the same repo. Pure, so node --test runs it.

/** The project part of a ticket key: PROJ for PROJ-123. */
export const projectOf = (key: string): string => key.split('-')[0].toUpperCase()

/**
 * The folder to preselect: the one this ticket was last started in, else a repo named after the ticket, else
 * the one its epic was last started in, else the one last used for any ticket of its project. Null: none known.
 */
export function suggestDir(dirs: Record<string, string>, key: string, epic: string | null, named: string | null): string | null {
  return dirs[key] ?? named ?? (epic ? dirs[`epic:${epic}`] : undefined) ?? dirs[`project:${projectOf(key)}`] ?? null
}

/** The memory after a session for `key` started in `dir`. */
export function rememberDir(dirs: Record<string, string>, key: string, epic: string | null, dir: string): Record<string, string> {
  return { ...dirs, [key]: dir, [`project:${projectOf(key)}`]: dir, ...(epic ? { [`epic:${epic}`]: dir } : {}) }
}
