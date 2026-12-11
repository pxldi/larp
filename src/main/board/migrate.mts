// Where the board keeps its config and data, the one-time move from jiradash's config.toml to trackers.json,
// and the one from schnipsel's names to QUEST's. No Electron in here: encryption comes in as a function, so
// node --test can run it.
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parse } from 'smol-toml'
import { fromJiradash } from '../../../shared/trackers-config.mts'
import { OLD_KIND, renamedId } from '../../../shared/quest-rename.mts'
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
/** State of the extensions, `<id>.json` each. */
export const extDataDir = (p: Paths): string => join(p.data, APP_ID, 'ext')
export const oldConfigPath = (p: Paths): string => join(p.config, 'jiradash/config.toml')
const oldDataDir = (p: Paths): string => join(p.data, 'jiradash')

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
  await mkdir(join(p.config, APP_ID), { recursive: true })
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

/** Moves `from` to `to` unless `to` exists already; nothing when `from` is gone. */
async function moveOnce(from: string, to: string): Promise<void> {
  if (existsSync(from) && !existsSync(to)) await rename(from, to)
}

/**
 * QUEST boards from when it was called schnipsel get the new kind, and the ids the setup gave them get the new
 * names: `schnipsel` → `quest`. The tracker's secret in secrets.json, a token file LARP wrote, the board cache
 * and the event cursor move along, and so do the browser logins (schnipsel-oauth/). The secrets keep their
 * ciphertext; a login is keyed by its URL, so it stays valid. trackers.json is written last, so a run that
 * stops halfway is done again on the next start. Returns the ids that changed, old → new.
 */
export async function migrateSchnipsel(p: Paths): Promise<Record<string, string> | null> {
  const file = trackersPath(p)
  if (!existsSync(file)) return null
  const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
  const list = Array.isArray(raw.trackers) ? (raw.trackers as Record<string, unknown>[]) : []
  if (!list.some((t) => t?.kind === OLD_KIND)) return null
  const taken = new Set(list.map((t) => t?.id))
  const ids: Record<string, string> = {}
  for (const t of list) {
    if (t?.kind !== OLD_KIND || typeof t.id !== 'string') continue
    const to = renamedId(t.id)
    if (to !== t.id && !taken.has(to)) {
      ids[t.id] = to
      taken.add(to)
    }
  }

  const secrets = await readSecrets(p)
  let rekeyed = false
  for (const [from, to] of Object.entries(ids))
    if (secrets[from]) {
      secrets[to] ??= secrets[from]
      delete secrets[from]
      rekeyed = true
    }
  if (rekeyed) await writeSecrets(p, secrets)

  const own = (id: string): string => join(dirname(file), `${id}.token`)
  const data = boardDataDir(p)
  for (const [from, to] of Object.entries(ids)) {
    await moveOnce(own(from), own(to))
    await moveOnce(join(data, `${from}.json`), join(data, `${to}.json`))
    await moveOnce(join(data, `${from}.cursor`), join(data, `${to}.cursor`))
  }
  await moveOnce(join(p.config, APP_ID, 'schnipsel-oauth'), join(p.config, APP_ID, 'quest-oauth'))

  const trackers = list.map((t) => {
    if (t?.kind !== OLD_KIND) return t
    const id = ids[t.id as string] ?? t.id
    return {
      ...t,
      id,
      kind: 'quest',
      ...(t.name === OLD_KIND ? { name: 'QUEST' } : {}),
      ...(t.tokenFile === own(t.id as string) ? { tokenFile: own(id as string) } : {})
    }
  })
  await writeFile(`${file}.tmp`, `${JSON.stringify({ ...raw, trackers }, null, 2)}\n`)
  await rename(`${file}.tmp`, file)
  return ids
}
