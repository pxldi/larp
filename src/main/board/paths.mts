// Where the board keeps its config, secrets, and data.
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { APP_ID } from '../../../shared/brand.mts'
import { baseDirs, expandHome as expandHomeDir } from '../../../shared/paths.mts'

export interface Paths {
  home: string
  /** XDG_CONFIG_HOME */
  config: string
  /** XDG_DATA_HOME */
  data: string
}

export function paths(env: NodeJS.ProcessEnv = process.env): Paths {
  const home = homedir()
  const b = baseDirs(env, home)
  return { home, config: b.config, data: b.data }
}

export const trackersPath = (p: Paths): string => join(p.config, APP_ID, 'trackers.json')
export const secretsPath = (p: Paths): string => join(p.config, APP_ID, 'secrets.json')
/** Board caches (`<tracker>.json`) and state (repo per ticket). */
export const boardDataDir = (p: Paths): string => join(p.data, APP_ID, 'board')

export const expandHome = (path: string, home: string): string => expandHomeDir(path, home)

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
  await mkdir(join(p.config, APP_ID), { recursive: true })
  await writeFile(secretsPath(p), JSON.stringify(s, null, 2), { mode: 0o600 })
  await chmod(secretsPath(p), 0o600)
}
