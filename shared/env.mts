// The app's environment variables: LARP_<NAME>. The names from before the rename (WUSEL_<NAME>) still work for
// one release, with a warning on stderr, so a shell alias or a unit file that sets them keeps working meanwhile.
const OLD_PREFIX = 'WUSEL_'
const warned = new Set<string>()

/** LARP_<name>, else the old WUSEL_<name> (warned about once per name), else undefined. */
export function appEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const now = env[`LARP_${name}`]
  if (now !== undefined) return now
  const old = env[`${OLD_PREFIX}${name}`]
  if (old !== undefined && !warned.has(name)) {
    warned.add(name)
    console.warn(`larp: ${OLD_PREFIX}${name} is deprecated and goes away in the next release; set LARP_${name} instead`)
  }
  return old
}
