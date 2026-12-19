// Shared types and pure helpers for Tailscale-only remote nodes and pairing.
// Zero Node-only imports so the daemon, Electron main, renderer, and tests all share one contract.

export const DEFAULT_REMOTE_PORT = 7433
export const DEFAULT_SERVE_PORT = 8443
export const PAIR_SCHEME = 'atlas'
export const TOKEN_PREFIX = 'larp_rt_'
export const PAIR_TTL_MS = 5 * 60_000

export interface NodeCapabilities {
  files: boolean
  vcs: boolean
  media: boolean
  reviews: boolean
  resources: boolean
  respond: boolean
}

export interface NodeIdentity {
  id: string
  name: string
  platform: string
  hostname: string
  tailscaleDns: string | null
  tailscaleUser: string | null
  version: string
  startedAt: string
  capabilities: NodeCapabilities
}

export interface RemotePeer {
  dnsName: string
  hostName: string
  os: string
  online: boolean
  ips: string[]
  self: boolean
  userLogin: string | null
}

export interface PairedClient {
  id: string
  name: string
  createdAt: string
  lastSeenAt: string | null
  userLogin: string | null
}

export interface RemoteConfig {
  enabled: boolean
  /** Loopback HTTP/WS port on 127.0.0.1. Never exposed directly on non-loopback interfaces. */
  port: number
  /** Tailscale Serve HTTPS port (default 8443 to avoid colliding with existing port 443 services). */
  servePort: number
  /** Require Tailscale-User-Login header injected by Tailscale Serve. */
  requireTailscaleUser: boolean
  /** Allowed Tailscale user logins (lowercase). Empty = auto-allow only this node's own Tailscale user. */
  allowedUsers: string[]
  /** Optional friendly display name for this node; defaults to Tailscale host name or OS hostname. */
  name: string | null
}

export interface TailscaleStatusInfo {
  installed: boolean
  running: boolean
  dnsName: string | null
  userLogin: string | null
  serveActive: boolean
  error: string | null
}

export interface RemoteStatus {
  node: NodeIdentity
  config: RemoteConfig
  listening: boolean
  listenUrl: string | null
  serveUrl: string | null
  tailscale: TailscaleStatusInfo
  clients: PairedClient[]
}

export interface PairOffer {
  code: string
  expiresAt: string
  url: string
  uri: string
  nodeId: string
  name: string
}

export interface PairClaimRequest {
  code: string
  deviceName: string
}

export interface PairClaimResponse {
  token: string
  client: PairedClient
  node: NodeIdentity
}

export interface ParsedPairUri {
  v: 1
  url: string
  code: string
  nodeId: string
  name: string
}

export interface BundleNode {
  url: string
  code: string
  nodeId: string
  name: string
}

export interface ParsedBundleUri {
  v: 1
  nodes: BundleNode[]
}

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  enabled: false,
  port: DEFAULT_REMOTE_PORT,
  servePort: DEFAULT_SERVE_PORT,
  requireTailscaleUser: true,
  allowedUsers: [],
  name: null
}

const isPort = (v: unknown, min: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= 65535

/** Clean a Tailscale MagicDNS name (strip trailing dot and whitespace, lowercase). */
export function normalizeDnsName(dns: string): string {
  return dns.trim().replace(/\.+$/, '').toLowerCase()
}

/** Build the Tailscale Serve HTTPS base URL for a MagicDNS name and HTTPS port. */
export function tailscaleHttpsUrl(dnsName: string, servePort = DEFAULT_SERVE_PORT): string {
  const clean = normalizeDnsName(dnsName)
  if (!clean) throw new Error('Tailscale DNS name is empty')
  if (!isPort(servePort, 1)) throw new Error(`Invalid Tailscale Serve port: ${servePort}`)
  return servePort === 443 ? `https://${clean}` : `https://${clean}:${servePort}`
}

/**
 * Verify a remote node URL is strictly Tailscale HTTPS (*.ts.net).
 * Prevents accidentally configuring plaintext HTTP or non-Tailscale hosts.
 */
export function isTailscaleUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:') return false
    const host = normalizeDnsName(u.hostname)
    return host.endsWith('.ts.net') && host.split('.').length >= 3
  } catch {
    return false
  }
}

/** Normalize a node base URL: trim trailing slashes and verify it is a valid Tailscale HTTPS URL. */
export function normalizeTailscaleUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!isTailscaleUrl(trimmed)) throw new Error('Remote node URL must be a Tailscale HTTPS URL (https://<node>.<tailnet>.ts.net[:port])')
  const u = new URL(trimmed)
  const host = normalizeDnsName(u.hostname)
  const port = u.port && u.port !== '443' ? `:${u.port}` : ''
  return `https://${host}${port}`
}

export function parseRemoteConfig(raw: unknown): RemoteConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_REMOTE_CONFIG }
  const obj = raw as Record<string, unknown>
  const enabled = obj.enabled === true
  const port = isPort(obj.port, 1024) ? obj.port : DEFAULT_REMOTE_PORT
  const servePort = isPort(obj.servePort, 1) ? obj.servePort : DEFAULT_SERVE_PORT
  const requireTailscaleUser = obj.requireTailscaleUser !== false
  const allowedUsers = Array.isArray(obj.allowedUsers)
    ? [...new Set(obj.allowedUsers.filter((u): u is string => typeof u === 'string' && u.trim().length > 0).map((u) => u.trim().toLowerCase()))]
    : []
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 64) : null
  return { enabled, port, servePort, requireTailscaleUser, allowedUsers, name }
}

export function patchRemoteConfig(current: RemoteConfig, patch: unknown): RemoteConfig {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('remote config patch must be an object')
  const obj = patch as Record<string, unknown>
  const next: RemoteConfig = { ...current, allowedUsers: [...current.allowedUsers] }
  if ('enabled' in obj) {
    if (typeof obj.enabled !== 'boolean') throw new Error('enabled must be a boolean')
    next.enabled = obj.enabled
  }
  if ('port' in obj) {
    if (!isPort(obj.port, 1024)) throw new Error('port must be an integer between 1024 and 65535')
    next.port = obj.port
  }
  if ('servePort' in obj) {
    if (!isPort(obj.servePort, 1)) throw new Error('servePort must be an integer between 1 and 65535')
    next.servePort = obj.servePort
  }
  if ('requireTailscaleUser' in obj) {
    if (typeof obj.requireTailscaleUser !== 'boolean') throw new Error('requireTailscaleUser must be a boolean')
    next.requireTailscaleUser = obj.requireTailscaleUser
  }
  if ('allowedUsers' in obj) {
    if (!Array.isArray(obj.allowedUsers) || !obj.allowedUsers.every((u) => typeof u === 'string'))
      throw new Error('allowedUsers must be an array of Tailscale user logins')
    next.allowedUsers = [...new Set(obj.allowedUsers.map((u) => u.trim().toLowerCase()).filter(Boolean))]
  }
  if ('name' in obj) {
    if (obj.name !== null && typeof obj.name !== 'string') throw new Error('name must be a string or null')
    const trimmed = typeof obj.name === 'string' ? obj.name.trim() : ''
    next.name = trimmed ? trimmed.slice(0, 64) : null
  }
  return next
}

/** Encode a single-node pairing offer as a compact QR-friendly URI. */
export function formatPairUri(offer: { url: string; code: string; nodeId: string; name: string }): string {
  const params = new URLSearchParams({
    v: '1',
    url: offer.url,
    code: offer.code,
    nodeId: offer.nodeId,
    name: offer.name
  })
  return `${PAIR_SCHEME}://pair?${params.toString()}`
}

/** Parse a single-node pairing URI scanned from QR or pasted in Desktop/CLI. */
export function parsePairUri(input: string): ParsedPairUri | null {
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    return null
  }
  if (u.protocol !== `${PAIR_SCHEME}:` || u.hostname !== 'pair') return null
  if (u.searchParams.get('v') !== '1') return null
  const rawUrl = u.searchParams.get('url') ?? ''
  const code = (u.searchParams.get('code') ?? '').trim()
  const nodeId = (u.searchParams.get('nodeId') ?? '').trim()
  const name = (u.searchParams.get('name') ?? '').trim()
  if (!code || !nodeId || !name || !isTailscaleUrl(rawUrl)) return null
  return { v: 1, url: normalizeTailscaleUrl(rawUrl), code, nodeId, name }
}

/** Encode a multi-node pairing bundle (for onboarding Android from Desktop with all nodes at once). */
export function formatBundleUri(nodes: BundleNode[]): string {
  const clean = nodes.map((n) => ({
    url: normalizeTailscaleUrl(n.url),
    code: n.code.trim(),
    nodeId: n.nodeId.trim(),
    name: n.name.trim()
  }))
  const params = new URLSearchParams({ v: '1', nodes: JSON.stringify(clean) })
  return `${PAIR_SCHEME}://bundle?${params.toString()}`
}

/** Parse a multi-node pairing bundle URI. */
export function parseBundleUri(input: string): ParsedBundleUri | null {
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    return null
  }
  if (u.protocol !== `${PAIR_SCHEME}:` || u.hostname !== 'bundle') return null
  if (u.searchParams.get('v') !== '1') return null
  const rawNodes = u.searchParams.get('nodes')
  if (!rawNodes) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(rawNodes)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || !parsed.length) return null
  const nodes: BundleNode[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const o = item as Record<string, unknown>
    if (typeof o.url !== 'string' || typeof o.code !== 'string' || typeof o.nodeId !== 'string' || typeof o.name !== 'string') return null
    if (!isTailscaleUrl(o.url) || !o.code.trim() || !o.nodeId.trim() || !o.name.trim()) return null
    nodes.push({ url: normalizeTailscaleUrl(o.url), code: o.code.trim(), nodeId: o.nodeId.trim(), name: o.name.trim() })
  }
  return { v: 1, nodes }
}
