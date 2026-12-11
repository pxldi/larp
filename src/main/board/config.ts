// The trackers to run: the demo boards with LARP_DEMO, else trackers.json (migrated once from jiradash's
// config.toml). API tokens live in secrets.json, encrypted with safeStorage. Without a keyring behind it
// (safeStorage's "basic_text" on Linux) nothing is encrypted for real, so tokens then stay in their own file.
import { nativeImage, safeStorage } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BoardData, JiraAddRequest, JiraProbe, QuestAddRequest, QuestProbe, Tracker, TrackerCapabilities } from '../../../shared/board'
import {
  DEFAULT_PROJECTS_DIR,
  freeId,
  isJira,
  isQuest,
  parseTrackersFile,
  type QuestTrackerConfig,
  sprintJqlFor,
  type TrackerConfig,
  withoutTracker,
  withSessions,
  withTracker
} from '../../../shared/trackers-config.mts'
import { DEMO, DEMO_MAIN, DEMO_SIDE, DemoTracker } from '../jira/demo'
import { JiraTracker } from '../jira/jira'
import { probe, QuestTracker, type TokenProvider } from '../quest/tracker.mts'
import { type Grant, loopbackLogin, revoke, TokenSource, type TokenSet } from '../../../shared/quest-oauth.mts'
import {
  boardDataDir,
  expandHome,
  extDataDir,
  migrateJiradash,
  migrateSchnipsel,
  type Paths,
  paths,
  readSecrets,
  trackersPath,
  writeSecrets
} from './migrate.mts'
import { APP_ID, APP_NAME } from '../../../shared/brand.mts'
import { appEnv } from '../../../shared/env.mts'

export interface Setup {
  trackers: Tracker[]
  /** Sections of trackers.json's "extensions", by extension id. */
  extensions: Record<string, unknown>
  projectsDir: string
  /** Where caches and state go. */
  dataDir: string
  /** Where extensions keep their state. */
  extDir: string
  /** trackers.json could not be read. */
  error: string | null
}

/** A safeStorage that really encrypts, or null. */
function encryptor(): ((plain: string) => string) | null {
  if (!safeStorage.isEncryptionAvailable()) return null
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return null
  return (plain) => safeStorage.encryptString(plain).toString('base64')
}

/** Store a tracker's secret (the onboarding uses this); false when there is no keyring to protect it. */
export async function saveSecret(tracker: string, name: string, value: string): Promise<boolean> {
  const enc = encryptor()
  if (!enc) return false
  const p = paths()
  const all = await readSecrets(p)
  await writeSecrets(p, { ...all, [tracker]: { ...all[tracker], [name]: enc(value) } })
  return true
}

async function secret(tracker: string, name: string): Promise<string | null> {
  const v = (await readSecrets(paths()))[tracker]?.[name]
  if (!v || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(v, 'base64'))
  } catch {
    return null
  }
}

/** Stands in for a tracker that cannot run (no token, a kind this version does not know): its board shows why. */
class BrokenTracker implements Tracker {
  readonly site = ''
  readonly prefixes: string[]
  readonly issueUrl = ''
  readonly capabilities: TrackerCapabilities = { confluence: false }
  readonly id: string
  readonly kind: string
  readonly name: string
  constructor(
    cfg: TrackerConfig,
    private error: string
  ) {
    this.id = cfg.id
    this.kind = cfg.kind
    this.name = cfg.name
    this.prefixes = Array.isArray(cfg.prefixes) ? (cfg.prefixes as string[]) : []
  }
  private fail(): never {
    throw new Error(this.error)
  }
  snapshot = async (): Promise<BoardData> => this.fail()
  issue = async (): Promise<never> => this.fail()
  transition = async (): Promise<never> => this.fail()
  comments = async (): Promise<never> => this.fail()
  addComment = async (): Promise<never> => this.fail()
  createSubtask = async (): Promise<never> => this.fail()
  assignable = async (): Promise<never> => this.fail()
  assign = async (): Promise<never> => this.fail()
  activity = async (): Promise<never> => this.fail()
}

/** Covers and avatars at board size, so the board cache stays small. Formats nativeImage cannot read pass as they are. */
function shrink(data: Buffer, type: string): { data: Buffer; type: string } | null {
  const img = nativeImage.createFromBuffer(data)
  if (img.isEmpty()) return data.length <= 400_000 ? { data, type } : null
  const small = img.getSize().width > 480 ? img.resize({ width: 480, quality: 'good' }) : img
  return type === 'image/jpeg' ? { data: small.toJPEG(80), type } : { data: small.toPNG(), type: 'image/png' }
}

function questTracker(cfg: QuestTrackerConfig, token: string | TokenProvider, p: Paths): QuestTracker {
  const file = join(boardDataDir(p), `${cfg.id}.cursor`)
  return new QuestTracker({
    ...cfg,
    token,
    shrink,
    cursor: {
      load: async () => {
        const n = Number((await readFile(file, 'utf8').catch(() => '')).trim())
        return Number.isInteger(n) && n > 0 ? n : null
      },
      save: async (id) => {
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, String(id))
      }
    },
    log: (m) => console.log(m)
  })
}

async function make(cfg: TrackerConfig, p: Paths): Promise<Tracker> {
  if (!isJira(cfg) && !isQuest(cfg))
    return new BrokenTracker(cfg, `This version of LARP does not know the tracker kind "${cfg.kind}" yet`)
  if (isQuest(cfg) && cfg.auth === 'oauth') {
    const src = await sourceFor(cfg.url)
    return src ? questTracker(cfg, src, p) : new BrokenTracker(cfg, `Not logged in to ${cfg.url}. Open Settings → Boards, remove it and add it again.`)
  }
  const token =
    (await secret(cfg.id, 'token')) ??
    (cfg.tokenFile ? await readFile(expandHome(cfg.tokenFile, p.home), 'utf8').then((s) => s.trim(), () => null) : null)
  if (!token) return new BrokenTracker(cfg, `No API token for ${cfg.name} (${cfg.id})`)
  return isJira(cfg) ? new JiraTracker(cfg, token) : questTracker(cfg, token, p)
}

// ---- Logins and adding trackers (the setup steps).

/** Where a QUEST login is kept: one per server URL, shared by every board on it. */
const grantKey = (url: string): string => `oauth:${url}`
const grantFile = (p: Paths, url: string): string =>
  join(p.config, APP_ID, 'quest-oauth', `${new URL(url).host.replace(/[^\w.-]/g, '_')}.json`)

async function saveGrant(g: Grant): Promise<void> {
  const p = paths()
  if (await saveSecret(grantKey(g.url), 'grant', JSON.stringify(g))) return
  // No keyring: a file only I can read, as the tokens get.
  const f = grantFile(p, g.url)
  await mkdir(dirname(f), { recursive: true })
  await writeFile(`${f}.tmp`, JSON.stringify(g), { mode: 0o600 })
  await rename(`${f}.tmp`, f)
}

async function loadGrant(url: string): Promise<Grant | null> {
  const raw = (await secret(grantKey(url), 'grant')) ?? (await readFile(grantFile(paths(), url), 'utf8').catch(() => null))
  if (!raw) return null
  try {
    const g = JSON.parse(raw) as Grant
    return g.url === url && g.clientId && g.refreshToken ? g : null
  } catch {
    return null
  }
}

/** One token source per QUEST URL in this process: two holders of one refresh token would end the login. */
const sources = new Map<string, TokenSource>()

async function sourceFor(url: string): Promise<TokenSource | null> {
  const have = sources.get(url)
  if (have) return have
  const g = await loadGrant(url)
  if (!g) return null
  const src = new TokenSource({ grant: g, save: saveGrant })
  sources.set(url, src)
  return src
}

/** Logins finished in the browser whose board is not picked yet, by handle; only main holds the tokens. */
const logins = new Map<string, { grant: Grant; tokens: TokenSet }>()

/**
 * Log in to a QUEST server in the browser and return a handle plus what the login sees. The grant is kept
 * only when a board of it is added. A new login replaces the URL's old one (its boards use the new one).
 */
export async function questLogin(rawUrl: string, open: (url: string) => void | Promise<void>, signal?: AbortSignal): Promise<{ login: string; probe: QuestProbe }> {
  if (DEMO) throw new Error('Not in demo mode')
  const url = cleanUrl(rawUrl)
  const r = await loopbackLogin({ url, name: APP_NAME, open, signal })
  const found = await probe(url, r.tokens.accessToken)
  const login = randomUUID()
  logins.set(login, r)
  return { login, probe: found }
}

function cleanUrl(raw: string): string {
  const url = String(raw ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\/[^/]+/.test(url)) throw new Error('The URL must start with http:// or https://')
  return url
}

/** Write one more tracker to trackers.json (after checking it against the others), its secret first. */
async function writeTracker(base: string, entry: Record<string, unknown>, token: string | null): Promise<TrackerConfig> {
  const p = paths()
  const file = trackersPath(p)
  const raw: unknown = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : {}
  const id = freeId(raw, base)
  const full: Record<string, unknown> = { id, ...entry }
  // Check against the other trackers (a prefix they own) before anything is written.
  withTracker(raw, full)
  if (token != null && !(await saveSecret(id, 'token', token))) {
    // No keyring: the token gets a file only I can read.
    const tokenFile = join(dirname(file), `${id}.token`)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(tokenFile, `${token}\n`, { mode: 0o600 })
    full.tokenFile = tokenFile
  }
  const next = withTracker(raw, full)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`)
  await rename(`${file}.tmp`, file)
  return parseTrackersFile(next).trackers.find((t) => t.id === id)!
}

/** The prefix a new tracker may claim: none when another tracker owns it already. */
async function freePrefix(prefix: string): Promise<string[]> {
  const file = trackersPath(paths())
  const raw: unknown = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : {}
  const owned = (Array.isArray((raw as { trackers?: unknown }).trackers) ? parseTrackersFile(raw).trackers : []).some(
    (t) => Array.isArray(t.prefixes) && t.prefixes.includes(prefix)
  )
  return owned ? [] : [prefix]
}

/**
 * Add a QUEST board to trackers.json and return it running. With `token` the token goes to the keyring (or a
 * file of its own without one); with `login` the browser login is kept for the board's URL.
 */
export async function addQuest(req: QuestAddRequest): Promise<Tracker> {
  if (DEMO) throw new Error('Not in demo mode')
  const url = cleanUrl(req.url)
  const login = req.login ? logins.get(req.login) : null
  if (req.login && (!login || login.grant.url !== url)) throw new Error('The login is gone. Log in again.')
  const token = login ? null : String(req.token ?? '').trim()
  if (!login && !token) throw new Error('URL and token are needed')
  const found = (await probe(url, login ? login.tokens.accessToken : token!)).boards.find((b) => b.id === Number(req.board))
  if (!found) throw new Error(`This login does not see board ${req.board}`)
  const entry: Record<string, unknown> = {
    kind: 'quest',
    name: String(req.name || '').trim() || found.project,
    url,
    board: found.id,
    prefixes: await freePrefix(found.projectKey),
    ...(login ? { auth: 'oauth' } : {})
  }
  if (login) {
    await saveGrant(login.grant)
    // The new login replaces the URL's old one in this process too.
    sources.set(url, new TokenSource({ grant: login.grant, tokens: login.tokens, save: saveGrant }))
    logins.delete(req.login!)
  }
  return make(await writeTracker('quest', entry, token), paths())
}

async function jiraGet<T>(site: string, email: string, token: string, path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${site}${path}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000)
    })
  } catch (e) {
    throw new Error(`${site} is not reachable: ${(e as Error).message}`)
  }
  if (res.status === 401 || res.status === 403) throw new Error('Jira refused the email and API token.')
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
  return (await res.json()) as T
}

/** Who the email and token belong to, and the Jira boards they see (the connection test). */
export async function jiraProbe(rawSite: string, email: string, token: string): Promise<JiraProbe> {
  if (DEMO) throw new Error('Not in demo mode')
  const site = cleanUrl(rawSite)
  const e = String(email ?? '').trim()
  const t = String(token ?? '').trim()
  if (!e || !t) throw new Error('Email and API token are needed')
  const me = await jiraGet<{ displayName: string }>(site, e, t, '/rest/api/3/myself')
  type B = { id: number; name: string; type: string; location?: { projectKey?: string; projectName?: string } }
  const boards: JiraProbe['boards'] = []
  for (let at = 0; at < 500; ) {
    const r = await jiraGet<{ values: B[]; isLast?: boolean }>(site, e, t, `/rest/agile/1.0/board?startAt=${at}&maxResults=50`)
    for (const b of r.values)
      if (b.location?.projectKey) boards.push({ id: b.id, name: b.name, type: b.type, projectKey: b.location.projectKey, project: b.location.projectName ?? b.location.projectKey })
    if (r.isLast !== false || !r.values.length) break
    at += r.values.length
  }
  return { me: me.displayName, boards }
}

/** Add a Jira board: the sprint query is my tickets of the board's project in the open sprints. */
export async function addJira(req: JiraAddRequest): Promise<Tracker> {
  if (DEMO) throw new Error('Not in demo mode')
  const site = cleanUrl(req.site)
  const found = (await jiraProbe(site, req.email, req.token)).boards.find((b) => b.id === Number(req.board))
  if (!found) throw new Error(`The token does not see board ${req.board}`)
  const entry = {
    kind: 'jira',
    name: String(req.name || '').trim() || found.project,
    site,
    email: String(req.email).trim(),
    board: found.id,
    jql: sprintJqlFor(found.projectKey),
    prefixes: await freePrefix(found.projectKey)
  }
  return make(await writeTracker('jira', entry, String(req.token).trim()), paths())
}

export async function loadSetup(): Promise<Setup> {
  if (DEMO) {
    // The demo never reads trackers.json or the keyring, and keeps its cache apart from real data.
    const trackers = [new DemoTracker(DEMO_MAIN), ...(appEnv('DEMO') === '2' ? [new DemoTracker(DEMO_SIDE)] : [])]
    const dir = join(tmpdir(), 'larp-demo')
    return { trackers, extensions: {}, projectsDir: DEFAULT_PROJECTS_DIR, dataDir: dir, extDir: join(dir, 'ext'), error: null }
  }
  const p = paths()
  const base = { trackers: [], extensions: {}, projectsDir: DEFAULT_PROJECTS_DIR, dataDir: boardDataDir(p), extDir: extDataDir(p) }
  try {
    const m = await migrateJiradash(p, encryptor())
    if (m) console.log(`board: moved ~/.config/jiradash/config.toml to ${trackersPath(p)} (token: ${m.token})`)
  } catch (e) {
    return { ...base, error: `Moving jiradash's config failed: ${(e as Error).message}` }
  }
  try {
    const ids = await migrateSchnipsel(p)
    if (ids) console.log(`board: schnipsel boards are QUEST boards now (ids: ${JSON.stringify(ids)})`)
  } catch (e) {
    return { ...base, error: `Renaming the schnipsel boards to QUEST failed: ${(e as Error).message}` }
  }
  if (!existsSync(trackersPath(p))) return { ...base, error: null }
  let file
  try {
    file = parseTrackersFile(JSON.parse(await readFile(trackersPath(p), 'utf8')))
  } catch (e) {
    return { ...base, error: `${trackersPath(p)}: ${(e as Error).message}` }
  }
  const trackers = await Promise.all(file.trackers.map((c) => make(c, p)))
  return { ...base, trackers, extensions: file.extensions, projectsDir: file.projectsDir, error: null }
}

/** The demo has no trackers.json: its switches live in memory. */
const demoOff = new Set<string>()

/**
 * The trackers whose board sessions may not use (trackers.json `sessions: false`), read fresh each time so the
 * app and the daemon's tool list go by the same file. A file that does not parse shuts every board.
 */
export async function sessionsOff(): Promise<{ all: boolean; ids: Set<string> }> {
  if (DEMO) return { all: false, ids: new Set(demoOff) }
  const file = trackersPath(paths())
  if (!existsSync(file)) return { all: false, ids: new Set() }
  try {
    return { all: false, ids: new Set(parseTrackersFile(JSON.parse(await readFile(file, 'utf8'))).trackers.filter((t) => t.sessions === false).map((t) => t.id)) }
  } catch {
    return { all: true, ids: new Set() }
  }
}

/** Set a tracker's "Sessions may use this board" switch in trackers.json. */
export async function setSessions(id: string, on: boolean): Promise<void> {
  if (DEMO) {
    if (on) demoOff.delete(id)
    else demoOff.add(id)
    return
  }
  const file = trackersPath(paths())
  const next = withSessions(JSON.parse(await readFile(file, 'utf8')), id, on)
  await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`)
  await rename(`${file}.tmp`, file)
}

/**
 * Take a tracker out of trackers.json and drop what LARP itself stored for it: its keyring secret, a token
 * file LARP wrote, and the QUEST login of its URL once no other board uses that login. A token file the
 * person pointed at stays, so does the board's cache.
 */
export async function removeTracker(id: string): Promise<void> {
  if (DEMO) throw new Error('Not in demo mode')
  const p = paths()
  const file = trackersPath(p)
  const raw: unknown = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : {}
  const { next, removed } = withoutTracker(raw, String(id))
  await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`)
  await rename(`${file}.tmp`, file)
  const secrets = await readSecrets(p)
  if (secrets[id]) {
    const { [id]: _, ...rest } = secrets
    await writeSecrets(p, rest)
  }
  if (removed.tokenFile === join(dirname(file), `${id}.token`)) await rm(String(removed.tokenFile), { force: true })
  const url = typeof removed.url === 'string' ? removed.url : null
  const others = (next.trackers as Record<string, unknown>[]).some((t) => t.auth === 'oauth' && t.url === url)
  if (removed.auth === 'oauth' && url && !others) {
    const g = await loadGrant(url)
    sources.delete(url)
    const all = await readSecrets(p)
    if (all[grantKey(url)]) {
      const { [grantKey(url)]: _, ...rest } = all
      await writeSecrets(p, rest)
    }
    await rm(grantFile(p, url), { force: true })
    if (g) void revoke(g)
  }
}
