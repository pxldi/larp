// Unified HTTP + WebSocket transport client for both local Unix socket/named pipe daemons
// and remote Tailscale Serve HTTPS/WSS daemons. Pure Node (shared by Electron main and CLI).
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { hostname } from 'node:os'
import type { Readable } from 'node:stream'
import WebSocket from 'ws'
import { daemonWs } from './ipc.mts'
import type { DaemonEvent } from './protocol.ts'
import { isTailscaleUrl, normalizeTailscaleUrl, parsePairUri, type NodeIdentity, type PairClaimResponse } from './remote.mts'
import type { NodeConnectionStatus } from './nodes.mts'

export interface RawHttpResponse {
  status: number
  headers: IncomingHttpHeaders
  stream: Readable
}

export interface DaemonTransport {
  readonly id: string
  readonly local: boolean
  readonly url: string | null
  api<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T>
  raw(method: string, path: string, headers?: Record<string, string>): Promise<RawHttpResponse>
  ws(path: string): WebSocket
  followEvents(
    onEvent: (e: DaemonEvent) => void,
    onStatus: (status: NodeConnectionStatus, error: string | null) => void
  ): () => void
}

export class HttpStatusError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function createLocalTransport(socketPath: string, id = 'local'): DaemonTransport {
  const api = <T,>(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<T> =>
    new Promise((ok, fail) => {
      const req = httpRequest({ socketPath, method, path, headers: { 'content-type': 'application/json' } }, (res) => {
        let raw = ''
        res.on('data', (c) => (raw += c))
        res.on('end', () => {
          let data: Record<string, unknown> = {}
          try {
            data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
          } catch {
            data = { error: raw || `HTTP ${res.statusCode}` }
          }
          if ((res.statusCode ?? 500) >= 400) fail(new HttpStatusError(String(data.error ?? `HTTP ${res.statusCode}`), res.statusCode ?? 500))
          else ok(data as T)
        })
      })
      req.on('error', fail)
      req.setTimeout(timeoutMs, () => req.destroy(new Error('daemon timeout')))
      req.end(body !== undefined ? JSON.stringify(body) : undefined)
    })

  const raw = (method: string, path: string, headers: Record<string, string> = {}): Promise<RawHttpResponse> =>
    new Promise((ok, fail) => {
      const req = httpRequest({ socketPath, method, path, headers }, (res) => {
        ok({ status: res.statusCode ?? 500, headers: res.headers, stream: res })
      })
      req.on('error', fail)
      req.end()
    })

  const ws = (path: string): WebSocket => daemonWs(socketPath, path)

  const followEvents = (
    onEvent: (e: DaemonEvent) => void,
    onStatus: (status: NodeConnectionStatus, error: string | null) => void
  ): (() => void) => {
    let cur: WebSocket | null = null
    let stopped = false
    let wait = 1000
    let timer: ReturnType<typeof setTimeout> | null = null
    const connect = (): void => {
      if (stopped) return
      onStatus('connecting', null)
      cur = ws('/events')
      cur.on('open', () => {
        wait = 1000
        onStatus('online', null)
      })
      cur.on('message', (d) => {
        try {
          onEvent(JSON.parse(String(d)) as DaemonEvent)
        } catch {
          /* ignore malformed frames */
        }
      })
      cur.on('close', () => {
        if (stopped) return
        onStatus('offline', null)
        timer = setTimeout(connect, (wait = Math.min(wait * 2, 15_000)))
      })
      cur.on('error', () => cur?.close())
    }
    connect()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      cur?.close()
    }
  }

  return { id, local: true, url: null, api, raw, ws, followEvents }
}

export interface RemoteTransportOptions {
  id: string
  url: string
  token: string
  /** Optional extra headers (used by unit tests simulating Tailscale Serve headers on loopback). */
  extraHeaders?: Record<string, string>
  /** Only for unit tests talking to loopback 127.0.0.1 HTTP. Production always enforces Tailscale HTTPS (*.ts.net). */
  allowLoopbackHttp?: boolean
}

function validateRemoteBaseUrl(rawUrl: string, allowLoopbackHttp: boolean): URL {
  if (allowLoopbackHttp) {
    const u = new URL(rawUrl.trim().replace(/\/+$/, ''))
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return u
  }
  return new URL(normalizeTailscaleUrl(rawUrl))
}

export function createRemoteTransport(opts: RemoteTransportOptions): DaemonTransport {
  const base = validateRemoteBaseUrl(opts.url, opts.allowLoopbackHttp === true)
  const isHttps = base.protocol === 'https:'
  const wsProto = isHttps ? 'wss:' : 'ws:'
  const baseHeaders = (): Record<string, string> => ({
    authorization: `Bearer ${opts.token}`,
    ...(opts.extraHeaders ?? {})
  })

  const makeReq = isHttps ? httpsRequest : httpRequest

  const api = <T,>(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<T> =>
    new Promise((ok, fail) => {
      const target = new URL(path, base)
      const req = makeReq(
        target,
        {
          method,
          headers: { 'content-type': 'application/json', ...baseHeaders() }
        },
        (res) => {
          let raw = ''
          res.on('data', (c) => (raw += c))
          res.on('end', () => {
            let data: Record<string, unknown> = {}
            try {
              data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
            } catch {
              data = { error: raw || `HTTP ${res.statusCode}` }
            }
            if ((res.statusCode ?? 500) >= 400) fail(new HttpStatusError(String(data.error ?? `HTTP ${res.statusCode}`), res.statusCode ?? 500))
            else ok(data as T)
          })
        }
      )
      req.on('error', fail)
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`remote node timeout (${base.host})`)))
      req.end(body !== undefined ? JSON.stringify(body) : undefined)
    })

  const raw = (method: string, path: string, headers: Record<string, string> = {}): Promise<RawHttpResponse> =>
    new Promise((ok, fail) => {
      const target = new URL(path, base)
      const req = makeReq(target, { method, headers: { ...headers, ...baseHeaders() } }, (res) => {
        ok({ status: res.statusCode ?? 500, headers: res.headers, stream: res })
      })
      req.on('error', fail)
      req.end()
    })

  const ws = (path: string): WebSocket => {
    const target = new URL(path, base)
    target.protocol = wsProto
    return new WebSocket(target.toString(), { headers: baseHeaders() })
  }

  const followEvents = (
    onEvent: (e: DaemonEvent) => void,
    onStatus: (status: NodeConnectionStatus, error: string | null) => void
  ): (() => void) => {
    let cur: WebSocket | null = null
    let stopped = false
    let wait = 1500
    let timer: ReturnType<typeof setTimeout> | null = null
    let authRejected = false

    const connect = (): void => {
      if (stopped || authRejected) return
      onStatus('connecting', null)
      cur = ws('/events')
      cur.on('open', () => {
        wait = 1500
        onStatus('online', null)
      })
      cur.on('message', (d) => {
        try {
          onEvent(JSON.parse(String(d)) as DaemonEvent)
        } catch {
          /* ignore malformed frames */
        }
      })
      cur.on('unexpected-response', (_req, res) => {
        const status = res.statusCode ?? 0
        if (status === 401 || status === 403) {
          authRejected = true
          onStatus('auth_error', status === 401 ? 'Token rejected or revoked — re-pair this node' : 'Not authorized by Tailscale policy on this node')
        } else {
          onStatus('offline', `HTTP ${status}`)
        }
        res.resume()
        cur?.close()
      })
      cur.on('close', (code, reason) => {
        if (stopped) return
        if (code === 4001) {
          authRejected = true
          onStatus('auth_error', String(reason) || 'Token revoked — re-pair this node')
          return
        }
        if (authRejected) return
        onStatus('offline', null)
        timer = setTimeout(connect, (wait = Math.min(wait * 2, 20_000)))
      })
      cur.on('error', (err) => {
        if (!authRejected) onStatus('offline', err.message)
        cur?.close()
      })
    }
    connect()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      cur?.close()
    }
  }

  return { id: opts.id, local: false, url: base.origin, api, raw, ws, followEvents }
}

/** Claim a pairing code against a remote Tailscale node and return its permanent Bearer token + NodeIdentity. */
export async function claimRemotePairing(opts: {
  url: string
  code: string
  deviceName?: string
  extraHeaders?: Record<string, string>
  allowLoopbackHttp?: boolean
}): Promise<PairClaimResponse> {
  const base = validateRemoteBaseUrl(opts.url, opts.allowLoopbackHttp === true)
  const makeReq = base.protocol === 'https:' ? httpsRequest : httpRequest
  const target = new URL('/remote/pair/claim', base)
  const body = JSON.stringify({ code: opts.code.trim(), deviceName: (opts.deviceName?.trim() || hostname()).slice(0, 64) })
  return new Promise((ok, fail) => {
    const req = makeReq(
      target,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(opts.extraHeaders ?? {}) }
      },
      (res) => {
        let raw = ''
        res.on('data', (c) => (raw += c))
        res.on('end', () => {
          let data: Record<string, unknown> = {}
          try {
            data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
          } catch {
            data = { error: raw || `HTTP ${res.statusCode}` }
          }
          if ((res.statusCode ?? 500) >= 400) fail(new HttpStatusError(String(data.error ?? `HTTP ${res.statusCode}`), res.statusCode ?? 500))
          else ok(data as unknown as PairClaimResponse)
        })
      }
    )
    req.on('error', fail)
    req.setTimeout(15_000, () => req.destroy(new Error(`pairing timeout (${base.host})`)))
    req.end(body)
  })
}

export async function claimPairUri(
  uri: string,
  deviceName?: string
): Promise<{ url: string; token: string; node: NodeIdentity }> {
  const parsed = parsePairUri(uri)
  if (!parsed) throw new Error('Invalid pairing URI (expected atlas://pair?v=1&url=https://....ts.net&code=...)')
  if (!isTailscaleUrl(parsed.url)) throw new Error('Only Tailscale HTTPS (*.ts.net) nodes are supported')
  const claimed = await claimRemotePairing({ url: parsed.url, code: parsed.code, deviceName })
  return { url: parsed.url, token: claimed.token, node: claimed.node }
}
