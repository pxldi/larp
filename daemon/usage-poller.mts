// Plan usage per account for the meters in the sidebar, fetched from Anthropic's OAuth usage endpoint with
// each account's own login. Claude Code keeps that login in <config dir>/.credentials.json and renews it
// itself while a session runs. LARP only reads the file (renewing would rotate the refresh token under
// Claude Code's feet); for an account whose token ran out it has Claude Code renew it (`renew`).
// The token goes to api.anthropic.com and nowhere else: not into logs, errors or the cache file.
// Antigravity and each Codex profile have their own quota meters from the daemon.
import { join } from 'node:path'
import { type Account, type AccountUsage, expandHome, mapUsage } from '../shared/accounts.mts'
import { APP_ID } from '../shared/brand.mts'

export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
/** How often each account is asked; the endpoint answers 429 when asked too often. */
export const POLL_MS = 5 * 60_000
/** A refresh asked for sooner than this after the last one reuses the numbers it has. */
const MIN_GAP_MS = 60_000

export interface UsageDeps {
  accounts: () => Promise<Account[]>
  /** A file's text, or null when it is missing. */
  readText: (path: string) => Promise<string | null>
  fetch: (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>
  home: string
  /** Has Claude Code renew the login in this config dir (absolute). */
  renew?: (dir: string) => Promise<void>
  now?: () => number
  /** The current Antigravity and Codex plan meters; null when there is no applicable login. */
  agy?: () => Promise<AccountUsage | null>
  codex?: () => Promise<AccountUsage[] | AccountUsage | null>
}

const OWN_LOGINS = ['agy', 'codex'] as const
type OwnLogin = (typeof OWN_LOGINS)[number]

type Oauth = { accessToken?: string; expiresAt?: number }

export class UsagePoller {
  private deps: UsageDeps
  private onChange: (u: AccountUsage[]) => void
  private known: Account[] = []
  private byId = new Map<string, AccountUsage>()
  private fetchedAt = new Map<string, number>()
  /** No request for this account before then (after a 429). */
  private notBefore = new Map<string, number>()
  private running: Promise<AccountUsage[]> | null = null
  private own = new Map<OwnLogin, AccountUsage[]>()
  private ownAt = new Map<OwnLogin, number>()
  /** The readings last sent to onChange. */
  private emitted = ''

  constructor(deps: UsageDeps, onChange: (u: AccountUsage[]) => void) {
    this.deps = deps
    this.onChange = onChange
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** The meters in account order. */
  list(): AccountUsage[] {
    const claude = this.known.length
      ? this.known.map((a) => this.byId.get(a.id) ?? { account: pick(a), windows: [], problem: null, updatedAt: null })
      : [...this.byId.values()]
    return [...claude, ...this.ownMeters()]
  }

  private ownMeters(): AccountUsage[] {
    return OWN_LOGINS.flatMap((agent) => this.own.get(agent) ?? [])
  }

  /** Numbers from an earlier run (the cache file), shown until the first answer. */
  seed(cached: AccountUsage[]): void {
    for (const reading of cached) {
      if (!reading?.account?.id || !Array.isArray(reading.windows)) continue
      const u = { ...reading, windows: reading.windows.map(({ label, pct, resetsAt }) => ({ label, pct, resetsAt })) }
      const provider = u.account.provider
      if (provider === 'agy' || provider === 'codex') {
        const meters = this.own.get(provider) ?? []
        if (!meters.some((meter) => meter.account.id === u.account.id)) this.own.set(provider, [...meters, u])
      } else if (!this.byId.has(u.account.id)) this.byId.set(u.account.id, u)
    }
  }

  /** Ask every account that is due; with `force`, every account not asked within the last minute. */
  poll(force = false): Promise<AccountUsage[]> {
    this.running ??= this.run(force).finally(() => (this.running = null))
    return this.running
  }

  private async run(force: boolean): Promise<AccountUsage[]> {
    try {
      this.known = await this.deps.accounts()
    } catch {
      /* the daemon is away: keep the accounts we had */
    }
    const now = this.now()
    await Promise.all(
      this.known.map(async (a) => {
        const at = this.fetchedAt.get(a.id) ?? 0
        if (now - at < (force ? MIN_GAP_MS : POLL_MS - 5_000)) return
        if (now < (this.notBefore.get(a.id) ?? 0)) return
        this.fetchedAt.set(a.id, now)
        this.byId.set(a.id, await this.fetchOne(a))
      })
    )
    await Promise.all(OWN_LOGINS.map(async (agent) => {
      const meter = this.deps[agent]
      if (!meter || now - (this.ownAt.get(agent) ?? -Infinity) < (force ? MIN_GAP_MS : POLL_MS - 5_000)) return
      this.ownAt.set(agent, now)
      // A failed ask keeps the last reading. A successful answer with no quota removes the meter.
      const next = await meter().catch(() => this.own.get(agent) ?? null)
      if (next) this.own.set(agent, Array.isArray(next) ? next : [next])
      else this.own.delete(agent)
    }))
    const after = this.list()
    const json = JSON.stringify(after)
    if (json !== this.emitted) {
      this.emitted = json
      this.onChange(after)
    }
    return after
  }

  private async fetchOne(a: Account): Promise<AccountUsage> {
    const prev = this.byId.get(a.id)
    const base = { account: pick(a), hint: null }
    const dir = expandHome(a.configDir, this.deps.home)
    const login = `CLAUDE_CONFIG_DIR=${a.configDir} claude /login`
    const read = async (): Promise<Oauth | null> => {
      try {
        const raw = await this.deps.readText(join(dir, '.credentials.json'))
        return raw ? ((JSON.parse(raw) as { claudeAiOauth?: Oauth }).claudeAiOauth ?? null) : null
      } catch {
        return null
      }
    }
    const expired = (o: Oauth | null): boolean => typeof o?.expiresAt === 'number' && o.expiresAt <= this.now()
    let oauth = await read()
    if (oauth?.accessToken && expired(oauth) && this.deps.renew) {
      await this.deps.renew(dir).catch(() => {})
      oauth = await read()
    }
    if (!oauth?.accessToken)
      return { ...base, windows: [], problem: 'Not signed in', hint: `No Claude Code login in ${a.configDir}. Run: ${login}`, updatedAt: null }
    if (expired(oauth))
      return {
        ...base,
        windows: [],
        problem: 'Sign-in expired',
        hint: `Claude Code renews it while a session runs on ${a.name}; or run: ${login}`,
        updatedAt: prev?.updatedAt ?? null
      }
    let status = 0
    try {
      const res = await this.deps.fetch(USAGE_URL, {
        headers: { Authorization: `Bearer ${oauth.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', Accept: 'application/json', 'User-Agent': APP_ID },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000)
      })
      status = res.status
      if (res.ok) return { ...base, windows: mapUsage(await res.json()), problem: null, updatedAt: new Date(this.now()).toISOString() }
    } catch {
      /* offline, timeout, bad JSON: status stays 0 */
    }
    if (status === 401 || status === 403)
      return { ...base, windows: [], problem: 'Sign-in expired', hint: `Anthropic refused the login. Run: ${login}`, updatedAt: prev?.updatedAt ?? null }
    if (status === 429) this.notBefore.set(a.id, this.now() + 2 * POLL_MS)
    // Keep the last numbers; say something only when there are none.
    if (prev?.windows.length) return { ...prev, account: pick(a) }
    return { ...base, windows: [], problem: status ? `Usage not available (HTTP ${status})` : 'Usage not available (offline)', updatedAt: null }
  }

  /** Poll now and then every POLL_MS; returns a function that stops it. */
  start(): () => void {
    void this.poll()
    const t = setInterval(() => void this.poll(), POLL_MS)
    t.unref()
    return () => clearInterval(t)
  }
}

const pick = (a: Account): AccountUsage['account'] => ({ id: a.id, name: a.name, provider: a.provider })

/** Meters for LARP_DEMO screenshots: made-up accounts without network requests. */
export function demoUsage(now = Date.now()): AccountUsage[] {
  const at = new Date(now).toISOString()
  return [
    {
      account: { id: 'default', name: 'Personal', provider: 'claude' },
      windows: [
        { label: 'Week', pct: 41, resetsAt: new Date(now + 4 * 86_400_000).toISOString() },
        { label: 'Week · Fable', pct: 18, resetsAt: new Date(now + 4 * 86_400_000).toISOString() }
      ],
      problem: null,
      updatedAt: at
    },
    {
      account: { id: 'team', name: 'Team', provider: 'claude' },
      windows: [
        { label: '5h', pct: 63, resetsAt: new Date(now + 2.6 * 3_600_000).toISOString() },
        { label: 'Week', pct: 27, resetsAt: new Date(now + 6 * 86_400_000).toISOString() }
      ],
      problem: null,
      updatedAt: at
    },
    {
      account: { id: 'agy', name: 'Antigravity', provider: 'agy' },
      windows: [
        { label: '5h · Gemini', pct: 22, resetsAt: new Date(now + 3.1 * 3_600_000).toISOString() },
        { label: 'Week · Gemini', pct: 35, resetsAt: new Date(now + 5 * 86_400_000).toISOString() },
        { label: '5h · Claude & GPT', pct: 4, resetsAt: new Date(now + 1.4 * 3_600_000).toISOString() },
        { label: 'Week · Claude & GPT', pct: 9, resetsAt: new Date(now + 6 * 86_400_000).toISOString() }
      ],
      problem: null,
      updatedAt: at
    }
  ]
}
