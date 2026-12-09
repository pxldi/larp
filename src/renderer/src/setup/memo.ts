// The last answer of each slow setup check (agents, logins, folders, boards, config), kept for the app's life.
// A step or settings section opened again shows it at once and refreshes it in place; only the very first open
// waits, behind placeholder rows.

const memo = new Map<string, unknown>()

export const remembered = <T>(key: string): T | null => (memo.get(key) as T | undefined) ?? null

export function remember<T>(key: string, v: T): T {
  memo.set(key, v)
  return v
}
