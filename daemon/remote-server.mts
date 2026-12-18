// Loopback HTTP + WebSocket listener for Tailscale Serve remote access.
// Always binds strictly to 127.0.0.1 and delegates request/upgrade handling to the daemon router after auth.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { WebSocket } from 'ws'
import type { PairedClient, RemoteConfig } from '../shared/remote.mts'
import type { RemoteAuthStore } from './remote-auth.mts'

export interface RequestContext {
  remote: boolean
  client: PairedClient | null
  userLogin: string | null
}

export interface RemoteServerDeps {
  auth: RemoteAuthStore
  getConfig: () => RemoteConfig
  getSelfUser: () => string | null
  onHttp: (req: IncomingMessage, res: ServerResponse, ctx: RequestContext) => Promise<void>
  onUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer, ctx: RequestContext, trackWs: (ws: WebSocket) => void) => void
}

export class RemoteServer {
  private readonly deps: RemoteServerDeps
  private server: Server | null = null
  private listeningPort: number | null = null
  private socketsByClient = new Map<string, Set<WebSocket>>()

  constructor(deps: RemoteServerDeps) {
    this.deps = deps
  }

  get listening(): boolean {
    return this.server !== null && this.listeningPort !== null
  }

  get port(): number | null {
    return this.listeningPort
  }

  get listenUrl(): string | null {
    return this.listeningPort !== null ? `http://127.0.0.1:${this.listeningPort}` : null
  }

  private track(clientId: string, ws: WebSocket): void {
    let set = this.socketsByClient.get(clientId)
    if (!set) {
      set = new Set()
      this.socketsByClient.set(clientId, set)
    }
    set.add(ws)
    ws.on('close', () => {
      const s = this.socketsByClient.get(clientId)
      s?.delete(ws)
      if (s && s.size === 0) this.socketsByClient.delete(clientId)
    })
  }

  /** Immediately close every open WebSocket belonging to a revoked client. */
  disconnectClient(clientId: string): void {
    const set = this.socketsByClient.get(clientId)
    if (!set) return
    for (const ws of set) ws.close(4001, 'token revoked')
    this.socketsByClient.delete(clientId)
  }

  async start(port: number): Promise<void> {
    if (this.server && this.listeningPort === port) return
    await this.stop()

    const srv = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://larp')
      const isPairClaim = req.method === 'POST' && url.pathname === '/remote/pair/claim'
      const auth = this.deps.auth.authorize(req, {
        config: this.deps.getConfig(),
        selfTailscaleUser: this.deps.getSelfUser(),
        allowUnauthenticated: isPairClaim
      })
      if (!auth.ok) {
        res.writeHead(auth.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: auth.error }))
        return
      }
      void this.deps.onHttp(req, res, { remote: true, client: auth.client, userLogin: auth.userLogin })
    })

    srv.on('upgrade', (req, socket, head) => {
      const auth = this.deps.auth.authorize(req, {
        config: this.deps.getConfig(),
        selfTailscaleUser: this.deps.getSelfUser(),
        allowUnauthenticated: false
      })
      if (!auth.ok || !auth.client) {
        const status = auth.ok ? 401 : auth.status
        const text = status === 403 ? 'Forbidden' : 'Unauthorized'
        socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`)
        socket.destroy()
        return
      }
      const clientId = auth.client.id
      this.deps.onUpgrade(req, socket, head, { remote: true, client: auth.client, userLogin: auth.userLogin }, (ws) => {
        this.track(clientId, ws)
      })
    })

    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error): void => reject(err)
      srv.once('error', onErr)
      srv.listen(port, '127.0.0.1', () => {
        srv.off('error', onErr)
        const addr = srv.address()
        this.server = srv
        this.listeningPort = typeof addr === 'object' && addr ? addr.port : port
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    for (const set of this.socketsByClient.values()) {
      for (const ws of set) ws.close(1001, 'remote listener stopped')
    }
    this.socketsByClient.clear()
    const srv = this.server
    this.server = null
    this.listeningPort = null
    if (!srv) return
    srv.closeAllConnections()
    await new Promise<void>((resolve) => srv.close(() => resolve()))
  }
}
