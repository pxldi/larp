// One-time moves from the app's old names. Both the daemon and the app run them on start, in any order.
//
// LARP was called wusel until 09.12.2026. Its config (~/.config/wusel, also Electron's userData: Local Storage,
// cookies, the browser panel's and web apps' partitions), state (~/.local/state/wusel), data
// (~/.local/share/wusel) and cache (~/.cache/wusel) move to `larp`. A folder moves only when the new one is
// missing: a rename on the same file system, so it moves whole or not at all. When both exist the new one is
// used and the old one is left alone. Inside the config folder the partitions get the new names, token file
// paths in trackers.json follow, and `keyring-name` records that safeStorage's key is in the keyring under
// "wusel" (see src/main/index.ts).
//
// Before that, wusel was called agentdash until 08.12.2026. What is left of that moves into the larp folders
// afterwards, entry by entry.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { APP_ID, OLD_ID } from './brand.mts'
import { type BaseDirs, baseDirs } from './paths.mts'

export { OLD_ID }
/** The file in the config folder that names the app name safeStorage's keyring entry was made under. */
export const KEYRING_FILE = 'keyring-name'

type Log = (line: string) => void

export interface RenameResult {
  /** Folders renamed in this run, old → new. */
  moved: [string, string][]
  /** Both the old and the new folder exist: the new one is used, the old one stays. */
  both: [string, string][]
  /** Not moved because the old app or daemon still uses it. */
  held: [string, string][]
}

export interface RenameOptions {
  env?: NodeJS.ProcessEnv
  home?: string
  log?: Log
  /** Leave the state folder (the old daemon still runs). */
  holdState?: boolean
  /** Leave the config folder (the old app still runs). */
  holdConfig?: boolean
}

type Kind = 'config' | 'state' | 'data' | 'cache'

/** Old and new folder per kind. */
export function renamePairs(b: BaseDirs): Record<Kind, [string, string]> {
  return {
    config: [join(b.config, OLD_ID), join(b.config, APP_ID)],
    state: [join(b.state, OLD_ID), join(b.state, APP_ID)],
    data: [join(b.data, OLD_ID), join(b.data, APP_ID)],
    cache: [join(b.cache, OLD_ID), join(b.cache, APP_ID)]
  }
}

/** The old daemon's default socket. */
export const oldSocket = (env: NodeJS.ProcessEnv = process.env, home = homedir()): string => join(baseDirs(env, home).runtime, `${OLD_ID}.sock`)

/** Something listens on this unix socket (Linux: /proc/net/unix; elsewhere never). */
export function listening(socket: string, table = '/proc/net/unix'): boolean {
  try {
    return readFileSync(table, 'utf8')
      .split('\n')
      .some((line) => line.trim().split(/\s+/)[7] === socket)
  } catch {
    return false
  }
}

/** The old Electron app runs: its SingletonLock in the old config folder names a live process on this host. */
export function oldAppRunning(oldConfig: string): boolean {
  let pid: number
  try {
    const m = readlinkSync(join(oldConfig, 'SingletonLock')).match(/^(.*)-(\d+)$/)
    if (!m || m[1] !== hostname()) return false
    pid = Number(m[2])
  } catch {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Renames `from` to `to`; across file systems a copy (the old folder stays then). */
function moveDir(from: string, to: string, log: Log): void {
  try {
    renameSync(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    cpSync(from, to, { recursive: true, verbatimSymlinks: true })
    log(`larp: copied ${from} to ${to} (another file system); the old folder stays, remove it when all is well`)
  }
}

/** The old name inside the config folder: the partitions' folders and token file paths in trackers.json. */
function fixConfig(oldDir: string, dir: string, home: string): void {
  const parts = join(dir, 'Partitions')
  if (existsSync(parts))
    for (const name of readdirSync(parts))
      if (name.startsWith(`${OLD_ID}-`)) {
        const to = join(parts, `${APP_ID}-${name.slice(OLD_ID.length + 1)}`)
        if (!existsSync(to)) renameSync(join(parts, name), to)
      }
  const file = join(dir, 'trackers.json')
  if (!existsSync(file)) return
  let raw: { trackers?: { tokenFile?: unknown }[] }
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return
  }
  const short = oldDir.startsWith(`${home}/`) ? `~/${oldDir.slice(home.length + 1)}` : null
  let changed = false
  for (const t of Array.isArray(raw.trackers) ? raw.trackers : []) {
    if (typeof t?.tokenFile !== 'string') continue
    for (const from of [oldDir, short])
      if (from && t.tokenFile.startsWith(`${from}/`)) {
        t.tokenFile = join(dir, t.tokenFile.slice(from.length + 1))
        changed = true
        break
      }
  }
  if (!changed) return
  writeFileSync(`${file}.tmp`, `${JSON.stringify(raw, null, 2)}\n`)
  renameSync(`${file}.tmp`, file)
}

/**
 * The move from wusel to larp. Safe to run on every start: what moved already is not there to move again.
 * Throws only when a rename fails for a reason other than crossing file systems.
 */
export function migrateFromWusel(o: RenameOptions = {}): RenameResult {
  const env = o.env ?? process.env
  const home = o.home ?? homedir()
  const log = o.log ?? ((line) => console.warn(line))
  const pairs = renamePairs(baseDirs(env, home))
  const r: RenameResult = { moved: [], both: [], held: [] }
  for (const [kind, [from, to]] of Object.entries(pairs) as [Kind, [string, string]][]) {
    if (!existsSync(from)) continue
    if (existsSync(to)) {
      r.both.push([from, to])
      log(`larp: both ${from} and ${to} exist; using ${to} and leaving ${from} alone`)
      continue
    }
    if ((kind === 'state' && o.holdState) || (kind === 'config' && o.holdConfig)) {
      r.held.push([from, to])
      continue
    }
    // The keyring entry keeps the old name: recorded before the move, so it travels with the folder.
    if (kind === 'config' && !existsSync(join(from, KEYRING_FILE))) writeFileSync(join(from, KEYRING_FILE), `${OLD_ID}\n`)
    moveDir(from, to, log)
    r.moved.push([from, to])
    log(`larp: moved ${from} to ${to}`)
  }
  const [oldConfig, config] = pairs.config
  if (existsSync(config)) fixConfig(oldConfig, config, home)
  return r
}

/** The app name safeStorage's keyring entry belongs to: `keyring-name` in the config folder, else `fallback`. */
export function keyringName(config: string, fallback: string): string {
  try {
    return readFileSync(join(config, KEYRING_FILE), 'utf8').trim() || fallback
  } catch {
    return fallback
  }
}

function mergeInto(from: string, to: string): void {
  if (!existsSync(from)) return
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const target = join(to, name)
    if (!existsSync(target)) renameSync(join(from, name), target)
  }
  try {
    rmdirSync(from)
  } catch {
    /* something stayed (already present in the new place): leave it */
  }
}

/** What is left of agentdash's state and config moves into the larp folders, entry by entry. */
export function migrateFromAgentdash(env: NodeJS.ProcessEnv = process.env, home = homedir()): void {
  const b = baseDirs(env, home)
  try {
    mergeInto(join(b.state, 'agentdash'), join(b.state, APP_ID))
    mergeInto(join(b.config, 'agentdash'), join(b.config, APP_ID))
  } catch {
    /* best effort: a fresh start works too */
  }
}
