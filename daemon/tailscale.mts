// Tailscale CLI & Tailscale Serve integration for remote daemon access.
// Strictly uses `tailscale serve` (tailnet-only HTTPS), never `tailscale funnel`.
import { execFile } from 'node:child_process'
import { normalizeDnsName, type RemotePeer, type TailscaleStatusInfo } from '../shared/remote.mts'

export interface ExecResult {
  stdout: string
  stderr: string
  error: NodeJS.ErrnoException | null
}

export type TailscaleRunner = (args: string[], timeoutMs?: number) => Promise<ExecResult>

export const defaultTailscaleRunner: TailscaleRunner = (args, timeoutMs = 8_000) =>
  new Promise((resolve) => {
    execFile('tailscale', args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error: error as NodeJS.ErrnoException | null })
    })
  })

interface RawTailscaleNode {
  DNSName?: string
  HostName?: string
  OS?: string
  Online?: boolean
  TailscaleIPs?: string[]
  UserID?: number
}

interface RawTailscaleStatus {
  BackendState?: string
  Self?: RawTailscaleNode
  Peer?: Record<string, RawTailscaleNode>
  User?: Record<string, { LoginName?: string; DisplayName?: string }>
}

export interface TailscaleInspection {
  info: TailscaleStatusInfo
  hostName: string | null
  peers: RemotePeer[]
}

function userLoginOf(raw: RawTailscaleStatus, userId: number | undefined): string | null {
  if (userId == null) return null
  const u = raw.User?.[String(userId)]
  return typeof u?.LoginName === 'string' && u.LoginName.trim() ? u.LoginName.trim().toLowerCase() : null
}

function mapNode(raw: RawTailscaleStatus, node: RawTailscaleNode, self: boolean): RemotePeer | null {
  const dnsName = typeof node.DNSName === 'string' ? normalizeDnsName(node.DNSName) : ''
  const hostName = typeof node.HostName === 'string' && node.HostName.trim() ? node.HostName.trim() : dnsName.split('.')[0] ?? ''
  if (!dnsName && !hostName) return null
  return {
    dnsName,
    hostName,
    os: typeof node.OS === 'string' ? node.OS : 'unknown',
    online: self ? true : node.Online === true,
    ips: Array.isArray(node.TailscaleIPs) ? node.TailscaleIPs.filter((x): x is string => typeof x === 'string') : [],
    self,
    userLogin: userLoginOf(raw, node.UserID)
  }
}

/** Parse `tailscale serve status --json` to verify whether `servePort` proxies `/` to loopback `port`. */
export function isServeActiveForPort(serveJson: string, port: number, servePort: number): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(serveJson)
  } catch {
    return false
  }
  if (!parsed || typeof parsed !== 'object') return false
  const root = parsed as {
    TCP?: Record<string, { HTTPS?: boolean }>
    Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>
  }
  const tcp = root.TCP?.[String(servePort)]
  if (!tcp?.HTTPS) return false
  const expectedTargets = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  const web = root.Web ?? {}
  for (const [hostPort, cfg] of Object.entries(web)) {
    if (!hostPort.endsWith(`:${servePort}`)) continue
    const proxy = cfg?.Handlers?.['/']?.Proxy?.replace(/\/+$/, '')
    if (proxy && expectedTargets.has(proxy)) return true
  }
  return false
}

export async function inspectTailscale(
  opts: { port?: number; servePort?: number; run?: TailscaleRunner } = {}
): Promise<TailscaleInspection> {
  const run = opts.run ?? defaultTailscaleRunner
  const statusRes = await run(['status', '--json'])
  if (statusRes.error) {
    const missing = statusRes.error.code === 'ENOENT'
    return {
      info: {
        installed: !missing,
        running: false,
        dnsName: null,
        userLogin: null,
        serveActive: false,
        error: missing ? 'Tailscale CLI is not installed' : statusRes.stderr.trim() || statusRes.error.message
      },
      hostName: null,
      peers: []
    }
  }
  let raw: RawTailscaleStatus
  try {
    raw = JSON.parse(statusRes.stdout) as RawTailscaleStatus
  } catch {
    return {
      info: { installed: true, running: false, dnsName: null, userLogin: null, serveActive: false, error: 'Could not parse tailscale status output' },
      hostName: null,
      peers: []
    }
  }
  const running = raw.BackendState === 'Running'
  const selfNode = raw.Self
  const dnsName = selfNode?.DNSName ? normalizeDnsName(selfNode.DNSName) : null
  const hostName = selfNode?.HostName?.trim() || null
  const userLogin = userLoginOf(raw, selfNode?.UserID)

  const peers: RemotePeer[] = []
  if (selfNode) {
    const selfPeer = mapNode(raw, selfNode, true)
    if (selfPeer) peers.push(selfPeer)
  }
  for (const peer of Object.values(raw.Peer ?? {})) {
    const mapped = mapNode(raw, peer, false)
    if (mapped) peers.push(mapped)
  }
  peers.sort((a, b) => Number(b.self) - Number(a.self) || Number(b.online) - Number(a.online) || a.hostName.localeCompare(b.hostName))

  let serveActive = false
  if (running && opts.port && opts.servePort) {
    const serveRes = await run(['serve', 'status', '--json'])
    if (!serveRes.error) serveActive = isServeActiveForPort(serveRes.stdout, opts.port, opts.servePort)
  }

  return {
    info: {
      installed: true,
      running,
      dnsName,
      userLogin,
      serveActive,
      error: running ? null : `Tailscale is ${raw.BackendState ?? 'not running'}`
    },
    hostName,
    peers
  }
}

export async function enableTailscaleServe(
  port: number,
  servePort: number,
  run: TailscaleRunner = defaultTailscaleRunner
): Promise<{ ok: boolean; error: string | null }> {
  const res = await run(['serve', '--bg', `--https=${servePort}`, `http://127.0.0.1:${port}`], 15_000)
  if (res.error) return { ok: false, error: res.stderr.trim() || res.error.message }
  return { ok: true, error: null }
}

export async function disableTailscaleServe(
  servePort: number,
  run: TailscaleRunner = defaultTailscaleRunner
): Promise<{ ok: boolean; error: string | null }> {
  const res = await run(['serve', `--https=${servePort}`, 'off'], 15_000)
  if (res.error) return { ok: false, error: res.stderr.trim() || res.error.message }
  return { ok: true, error: null }
}
