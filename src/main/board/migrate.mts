// Where the board keeps its config and data, and the one-time move from jiradash's config.toml to
// trackers.json. No Electron in here: encryption comes in as a function, so node --test can run it.
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { fromJiradash } from '../../../shared/trackers-config.mts'

export interface Paths {
  home: string
  /** XDG_CONFIG_HOME */
  config: string
  /** XDG_DATA_HOME */
  data: string
}

export function paths(env: NodeJS.ProcessEnv = process.env): Paths {
  const home = homedir()
  return { home, config: env.XDG_CONFIG_HOME ?? join(home, '.config'), data: env.XDG_DATA_HOME ?? join(home, '.local/share') }
}

export const trackersPath = (p: Paths): string => join(p.config, 'wusel/trackers.json')
export const secretsPath = (p: Paths): string => join(p.config, 'wusel/secrets.json')
/** Board caches (`<tracker>.json`) and state (repo per ticket). */
export const boardDataDir = (p: Paths): string => join(p.data, 'wusel/board')
/** State of the extensions, `<id>.json` each. */
export const extDataDir = (p: Paths): string => join(p.data, 'wusel/ext')
export const oldConfigPath = (p: Paths): string => join(p.config, 'jiradash/config.toml')
const oldDataDir = (p: Paths): string => join(p.data, 'jiradash')

export const expandHome = (path: string, home: string): string => path.replace(/^~(?=\/|$)/, home)

/** secrets.json: per tracker id, each secret as base64 of safeStorage's ciphertext. */
export type Secrets = Record<string, Record<string, string>>

export async function readSecrets(p: Paths): Promise<Secrets> {
  try {
    return JSON.parse(await readFile(secretsPath(p), 'utf8')) as Secrets
  } catch {
    return {}
  }
}

export async function writeSecrets(p: Paths, s: Secrets): Promise<void> {
  await mkdir(join(p.config, 'wusel'), { recursive: true })
  await writeFile(secretsPath(p), JSON.stringify(s, null, 2), { mode: 0o600 })
  await chmod(secretsPath(p), 0o600)
}

export interface Migration {
  /** secrets: encrypted in secrets.json; file: trackers.json points at the old token file; none: no token found. */
  token: 'secrets' | 'file' | 'none'
}

/**
 * jiradash's config.toml becomes trackers.json, once: never when trackers.json exists. The token goes into
 * secrets.json when `encrypt` is given (a keyring backs safeStorage), else trackers.json names the token file.
 * Cache and state move along. The old files stay where they are.
 */
export async function migrateJiradash(p: Paths, encrypt: ((plain: string) => string) | null): Promise<Migration | null> {
  if (existsSync(trackersPath(p)) || !existsSync(oldConfigPath(p))) return null
  const { file, tokenFile } = fromJiradash(parse(await readFile(oldConfigPath(p), 'utf8')))
  const jira = (file.trackers as Record<string, unknown>[])[0] as { id: string; tokenFile?: string }
  const token = await readFile(expandHome(tokenFile, p.home), 'utf8')
    .then((s) => s.trim() || null)
    .catch(() => null)
  let stored: Migration['token'] = 'none'
  if (token && encrypt) {
    await writeSecrets(p, { ...(await readSecrets(p)), [jira.id]: { token: encrypt(token) } })
    stored = 'secrets'
  } else {
    jira.tokenFile = tokenFile
    if (token) stored = 'file'
  }
  await mkdir(join(p.config, 'wusel'), { recursive: true })
  await writeFile(trackersPath(p), `${JSON.stringify(file, null, 2)}\n`)

  // jiradash's cache and state: the board shows at once, repo choices carry over.
  const dir = boardDataDir(p)
  await mkdir(dir, { recursive: true })
  if (existsSync(join(oldDataDir(p), 'cache.json')) && !existsSync(join(dir, `${jira.id}.json`)))
    await copyFile(join(oldDataDir(p), 'cache.json'), join(dir, `${jira.id}.json`))
  if (!existsSync(join(dir, 'state.json'))) {
    try {
      const old = JSON.parse(await readFile(join(oldDataDir(p), 'state.json'), 'utf8')) as Record<string, unknown>
      await writeFile(join(dir, 'state.json'), JSON.stringify({ claudeDirs: old.claudeDirs }))
    } catch {
      /* no old state */
    }
  }
  return { token: stored }
}
