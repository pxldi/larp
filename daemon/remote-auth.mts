// Token storage, one-time pairing codes, and Tailscale request authorization for remote clients.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { dirname, join } from 'node:path'
import { PAIR_TTL_MS, TOKEN_PREFIX, type PairedClient, type RemoteConfig } from '../shared/remote.mts'
import { replaceFile } from '../shared/replace-file.mts'
import { CONFIG_DIR } from './state.mts'

export const REMOTE_AUTH_FILE = join(CONFIG_DIR, 'remote.json')

interface StoredClient {
  id: string
  name: string
  tokenHash: string
  createdAt: string
  lastSeenAt: string | null
  userLogin: string | null
}

interface RemoteAuthFile {
  clients: StoredClient[]
}

interface PendingPair {
  codeHash: Buffer
  expiresAt: number
  label: string | null
}

const MAX_PENDING_PAIRS = 20
const LAST_SEEN_FLUSH_MS = 60_000

function sha256Buf(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest()
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function safeEqualHex(aHex: string, bBuf: Buffer): boolean {
  try {
    const aBuf = Buffer.from(aHex, 'hex')
    return aBuf.length === bBuf.length && timingSafeEqual(aBuf, bBuf)
  } catch {
    return false
  }
}

export function extractBearer(req: IncomingMessage): string | null {
  const header = req.headers.authorization
  if (typeof header !== 'string') return null
  const m = header.match(/^Bearer\s+(\S+)$/i)
  return m?.[1] ?? null
}

export type AuthCheckResult =
  | { ok: true; client: PairedClient | null; userLogin: string | null }
  | { ok: false; status: number; error: string }

export class RemoteAuthStore {
  private readonly file: string
  private readonly now: () => number
  private clients: StoredClient[] = []
  private pending: PendingPair[] = []
  private lastFlush = new Map<string, number>()
  private failedClaims = 0
  private failedWindowStart = 0
  private saveChain: Promise<void> = Promise.resolve()

  constructor(file = REMOTE_AUTH_FILE, now: () => number = () => Date.now()) {
    this.file = file
    this.now = now
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Partial<RemoteAuthFile>
      if (Array.isArray(raw.clients)) {
        this.clients = raw.clients.filter(
          (c): c is StoredClient =>
            !!c &&
            typeof c.id === 'string' &&
            typeof c.name === 'string' &&
            typeof c.tokenHash === 'string' &&
            /^[0-9a-f]{64}$/i.test(c.tokenHash) &&
            typeof c.createdAt === 'string'
        )
      }
    } catch {
      this.clients = []
    }
  }

  private save(): Promise<void> {
    const payload = JSON.stringify({ clients: this.clients }, null, 2)
    const run = async (): Promise<void> => {
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.${randomUUID()}.tmp`
      await writeFile(tmp, payload)
      if (process.platform !== 'win32') await chmod(tmp, 0o600).catch(() => {})
      await replaceFile(tmp, this.file)
    }
    this.saveChain = this.saveChain.then(run, run)
    return this.saveChain
  }

  private pruneExpired(): void {
    const t = this.now()
    this.pending = this.pending.filter((p) => p.expiresAt > t)
  }

  listClients(): PairedClient[] {
    return this.clients.map(({ id, name, createdAt, lastSeenAt, userLogin }) => ({
      id,
      name,
      createdAt,
      lastSeenAt,
      userLogin
    }))
  }

  /** Mint a one-time pairing code (valid for ttlMs, default 5 minutes). */
  createPairCode(label?: string | null, ttlMs = PAIR_TTL_MS): { code: string; expiresAt: string } {
    this.pruneExpired()
    if (this.pending.length >= MAX_PENDING_PAIRS) this.pending.shift()
    const code = randomBytes(24).toString('base64url')
    const expiresAt = this.now() + ttlMs
    this.pending.push({
      codeHash: sha256Buf(code),
      expiresAt,
      label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 64) : null
    })
    return { code, expiresAt: new Date(expiresAt).toISOString() }
  }

  /** Exchange a valid one-time pairing code for a persistent per-device bearer token. */
  async claimPairCode(
    code: string,
    deviceName: string,
    userLogin: string | null
  ): Promise<{ ok: true; token: string; client: PairedClient } | { ok: false; status: number; error: string }> {
    const t = this.now()
    if (t - this.failedWindowStart > 60_000) {
      this.failedWindowStart = t
      this.failedClaims = 0
    }
    if (this.failedClaims >= 10) return { ok: false, status: 429, error: 'too many failed pairing attempts; try again in a minute' }

    this.pruneExpired()
    const trimmed = code.trim()
    if (!trimmed) {
      this.failedClaims++
      return { ok: false, status: 400, error: 'pairing code is required' }
    }
    const candidate = sha256Buf(trimmed)
    let matchedIndex = -1
    for (let i = 0; i < this.pending.length; i++) {
      const entry = this.pending[i]
      if (entry.codeHash.length === candidate.length && timingSafeEqual(entry.codeHash, candidate)) {
        matchedIndex = i
        break
      }
    }
    if (matchedIndex < 0) {
      this.failedClaims++
      return { ok: false, status: 401, error: 'invalid or expired pairing code' }
    }

    const [entry] = this.pending.splice(matchedIndex, 1)
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
    const nowIso = new Date(t).toISOString()
    const cleanName = deviceName.trim().slice(0, 64) || entry.label || 'Remote client'
    const stored: StoredClient = {
      id: randomUUID(),
      name: cleanName,
      tokenHash: sha256Hex(token),
      createdAt: nowIso,
      lastSeenAt: nowIso,
      userLogin: userLogin?.toLowerCase() ?? null
    }
    this.clients.push(stored)
    await this.save()
    return {
      ok: true,
      token,
      client: {
        id: stored.id,
        name: stored.name,
        createdAt: stored.createdAt,
        lastSeenAt: stored.lastSeenAt,
        userLogin: stored.userLogin
      }
    }
  }

  verifyBearer(token: string): PairedClient | null {
    if (!token || !token.startsWith(TOKEN_PREFIX)) return null
    const candidate = sha256Buf(token)
    const found = this.clients.find((c) => safeEqualHex(c.tokenHash, candidate))
    if (!found) return null
    const t = this.now()
    found.lastSeenAt = new Date(t).toISOString()
    const prevFlush = this.lastFlush.get(found.id) ?? 0
    if (t - prevFlush >= LAST_SEEN_FLUSH_MS) {
      this.lastFlush.set(found.id, t)
      void this.save().catch(() => {})
    }
    return {
      id: found.id,
      name: found.name,
      createdAt: found.createdAt,
      lastSeenAt: found.lastSeenAt,
      userLogin: found.userLogin
    }
  }

  async revokeClient(id: string): Promise<boolean> {
    const before = this.clients.length
    this.clients = this.clients.filter((c) => c.id !== id)
    if (this.clients.length === before) return false
    this.lastFlush.delete(id)
    await this.save()
    return true
  }

  /**
   * Gate every HTTP request and WebSocket upgrade arriving on the remote loopback listener.
   * `allowUnauthenticated`: true only for `POST /remote/pair/claim`.
   */
  authorize(
    req: IncomingMessage,
    opts: { config: RemoteConfig; selfTailscaleUser: string | null; allowUnauthenticated?: boolean }
  ): AuthCheckResult {
    // 1. Never allow Tailscale Funnel (public internet) traffic.
    if (req.headers['tailscale-funnel-request']) {
      return { ok: false, status: 403, error: 'Tailscale Funnel requests are not allowed' }
    }
    // 2. Remote clients can never impersonate internal MCP session callers.
    if (req.headers['x-larp-caller'] !== undefined) {
      return { ok: false, status: 403, error: 'x-larp-caller is not allowed on remote connections' }
    }
    // 3. Enforce Tailscale Serve user identity header when strict mode is enabled.
    const rawUser = req.headers['tailscale-user-login']
    const userLogin = typeof rawUser === 'string' && rawUser.trim() ? rawUser.trim().toLowerCase() : null
    if (opts.config.requireTailscaleUser) {
      if (!userLogin) {
        return { ok: false, status: 403, error: 'Tailscale-User-Login header is required (connect via Tailscale Serve)' }
      }
      const allowed = opts.config.allowedUsers.length
        ? opts.config.allowedUsers
        : opts.selfTailscaleUser
          ? [opts.selfTailscaleUser.toLowerCase()]
          : []
      if (!allowed.length) {
        return { ok: false, status: 403, error: 'No Tailscale user identity is configured or detected on this node' }
      }
      if (!allowed.includes(userLogin)) {
        return { ok: false, status: 403, error: `Tailscale user "${userLogin}" is not authorized on this node` }
      }
    }
    // 4. Pairing claim route skips Bearer token check (verified by one-time pairing code instead).
    if (opts.allowUnauthenticated) {
      return { ok: true, client: null, userLogin }
    }
    // 5. Verify per-device Bearer token.
    const bearer = extractBearer(req)
    if (!bearer) return { ok: false, status: 401, error: 'missing Authorization Bearer token' }
    const client = this.verifyBearer(bearer)
    if (!client) return { ok: false, status: 401, error: 'invalid or revoked token' }
    return { ok: true, client, userLogin }
  }
}
