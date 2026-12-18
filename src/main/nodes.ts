// Multi-node manager for Desktop (local Unix socket daemon + N remote Tailscale Serve daemons).
// Pure Node (no direct electron import; safeStorage cipher is injected by src/main/index.ts), so node --test runs it.
import { hostname } from 'node:os'
import {
  claimPairUri,
  claimRemotePairing,
  createLocalTransport,
  createRemoteTransport,
  type DaemonTransport
} from '../../shared/node-client.mts'
import { LOCAL_NODE_ID, type NodeConnectionStatus, type NodeState } from '../../shared/nodes.mts'
import { RemoteNodeStore, type DecryptedRemoteNode, type TokenCipher } from '../../shared/nodes-store.mts'
import type { Project } from '../../shared/projects.mts'
import type { DaemonEvent, Session } from '../../shared/protocol.ts'
import { formatBundleUri, type BundleNode, type NodeIdentity, type PairOffer } from '../../shared/remote.mts'
import { SessionMirror } from '../../shared/session-mirror.mts'

interface ManagedNode {
  state: NodeState
  transport: DaemonTransport
  mirror: SessionMirror
  projects: Project[]
  stopFollow: (() => void) | null
}

export interface NodeManagerCallbacks {
  onNodesChanged: (nodes: NodeState[]) => void
  onSession: (prev: Session | undefined, next: Session, nodeId: string) => void
  onRemoved: (sessionId: string, nodeId: string) => void
  onProjectsChanged: (projects: Project[]) => void
  onDaemonEvent: (nodeId: string, e: DaemonEvent) => void
  onLocalUp: (up: boolean) => void
}

export interface NodeManagerOptions {
  localSocket: string
  nodesFile?: string
  cipher?: TokenCipher | null
  allowLoopbackHttp?: boolean
  extraHeaders?: Record<string, string>
  callbacks: NodeManagerCallbacks
}

export class NodeManager {
  private readonly store: RemoteNodeStore
  private readonly opts: NodeManagerOptions
  private readonly nodes = new Map<string, ManagedNode>()
  private readonly sessionToNode = new Map<string, string>()
  private started = false

  constructor(opts: NodeManagerOptions) {
    this.opts = opts
    this.store = new RemoteNodeStore({
      file: opts.nodesFile,
      cipher: opts.cipher ?? null,
      allowLoopbackHttp: opts.allowLoopbackHttp === true
    })
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    // Always register the local node first.
    this.registerLocal()
    const saved = await this.store.load()
    for (const remote of saved) this.registerRemote(remote)
    for (const node of this.nodes.values()) this.attachFollower(node)
    this.opts.callbacks.onNodesChanged(this.listNodes())
  }

  stop(): void {
    this.started = false
    for (const node of this.nodes.values()) {
      node.stopFollow?.()
      node.stopFollow = null
    }
  }

  private registerLocal(): void {
    const transport = createLocalTransport(this.opts.localSocket, LOCAL_NODE_ID)
    const managed: ManagedNode = {
      state: {
        id: LOCAL_NODE_ID,
        name: hostname(),
        local: true,
        url: null,
        status: 'connecting',
        error: null,
        identity: null,
        lastSeenAt: null
      },
      transport,
      mirror: new SessionMirror(),
      projects: [],
      stopFollow: null
    }
    this.nodes.set(LOCAL_NODE_ID, managed)
  }

  private registerRemote(entry: DecryptedRemoteNode): ManagedNode {
    const existing = this.nodes.get(entry.id)
    if (existing) {
      existing.stopFollow?.()
      existing.stopFollow = null
    }
    const transport = createRemoteTransport({
      id: entry.id,
      url: entry.url,
      token: entry.token,
      allowLoopbackHttp: this.opts.allowLoopbackHttp === true,
      extraHeaders: this.opts.extraHeaders
    })
    const managed: ManagedNode = {
      state: {
        id: entry.id,
        name: entry.name,
        local: false,
        url: entry.url,
        status: 'connecting',
        error: null,
        identity: existing?.state.identity ?? null,
        lastSeenAt: existing?.state.lastSeenAt ?? null
      },
      transport,
      mirror: existing?.mirror ?? new SessionMirror(),
      projects: existing?.projects ?? [],
      stopFollow: null
    }
    this.nodes.set(entry.id, managed)
    return managed
  }

  private tagSession(node: ManagedNode, s: Session): Session {
    return { ...s, nodeId: node.state.id, nodeName: node.state.name }
  }

  private tagProject(node: ManagedNode, p: Project): Project {
    return { ...p, nodeId: node.state.id }
  }

  private attachFollower(node: ManagedNode): void {
    node.stopFollow?.()
    node.stopFollow = node.transport.followEvents(
      (e) => {
        if (e.type === 'session') {
          const tagged = this.tagSession(node, e.session)
          const prev = node.mirror.known.get(tagged.id)
          if (!node.mirror.apply({ type: 'session', session: tagged })) return
          this.sessionToNode.set(tagged.id, node.state.id)
          this.opts.callbacks.onSession(prev, tagged, node.state.id)
          return
        }
        if (e.type === 'removed') {
          node.mirror.forget(e.id)
          if (this.sessionToNode.get(e.id) === node.state.id) this.sessionToNode.delete(e.id)
          this.opts.callbacks.onRemoved(e.id, node.state.id)
          return
        }
        if (e.type === 'projects') {
          node.projects = e.projects.map((p) => this.tagProject(node, p))
          this.opts.callbacks.onProjectsChanged(this.allProjects())
          return
        }
        this.opts.callbacks.onDaemonEvent(node.state.id, e)
      },
      (status: NodeConnectionStatus, error: string | null) => {
        const changed = node.state.status !== status || node.state.error !== error
        node.state.status = status
        node.state.error = error
        if (status === 'online') node.state.lastSeenAt = new Date().toISOString()
        if (node.state.local && changed) this.opts.callbacks.onLocalUp(status === 'online')
        if (changed) this.opts.callbacks.onNodesChanged(this.listNodes())
        if (status === 'online') {
          void this.refreshNodeInfo(node.state.id)
          void this.resyncNode(node.state.id).catch(() => {})
          void this.resyncProjects(node.state.id).catch(() => {})
        }
      }
    )
  }

  private async refreshNodeInfo(nodeId: string): Promise<void> {
    const node = this.nodes.get(nodeId)
    if (!node) return
    const identity = await node.transport.api<NodeIdentity>('GET', '/node/info', undefined, 5000).catch(() => null)
    if (!identity) return
    node.state.identity = identity
    if (node.state.local && identity.name) node.state.name = identity.name
    this.opts.callbacks.onNodesChanged(this.listNodes())
  }

  listNodes(): NodeState[] {
    return [...this.nodes.values()].map((n) => ({ ...n.state }))
  }

  getNode(nodeId: string): NodeState | undefined {
    const n = this.nodes.get(nodeId)
    return n ? { ...n.state } : undefined
  }

  transport(nodeId?: string | null): DaemonTransport {
    const id = nodeId && nodeId.trim() ? nodeId : LOCAL_NODE_ID
    const node = this.nodes.get(id)
    if (!node) throw new Error(`Unknown node: ${id}`)
    return node.transport
  }

  nodeIdOfSession(sessionId: string): string {
    return this.sessionToNode.get(sessionId) ?? LOCAL_NODE_ID
  }

  transportForSession(sessionId: string): DaemonTransport {
    return this.transport(this.nodeIdOfSession(sessionId))
  }

  isLocalSession(sessionId: string): boolean {
    return this.nodeIdOfSession(sessionId) === LOCAL_NODE_ID
  }

  onlineTransports(): DaemonTransport[] {
    return [...this.nodes.values()].filter((n) => n.state.status === 'online').map((n) => n.transport)
  }

  session(id: string): Session | undefined {
    const nid = this.sessionToNode.get(id)
    if (nid) return this.nodes.get(nid)?.mirror.known.get(id)
    for (const node of this.nodes.values()) {
      const s = node.mirror.known.get(id)
      if (s) return s
    }
    return undefined
  }

  hasSession(id: string): boolean {
    return this.session(id) !== undefined
  }

  allSessions(): Session[] {
    const out: Session[] = []
    for (const node of this.nodes.values()) {
      for (const s of node.mirror.known.values()) out.push(s)
    }
    return out
  }

  allProjects(): Project[] {
    const out: Project[] = []
    for (const node of this.nodes.values()) out.push(...node.projects)
    return out
  }

  forgetSession(id: string): void {
    const nid = this.sessionToNode.get(id)
    if (nid) {
      this.nodes.get(nid)?.mirror.forget(id)
      this.sessionToNode.delete(id)
    } else {
      for (const node of this.nodes.values()) node.mirror.forget(id)
    }
  }

  async resyncNode(nodeId: string): Promise<Session[]> {
    const node = this.nodes.get(nodeId)
    if (!node) return []
    const before = node.mirror.snapshot()
    const raw = await node.transport.api<Session[]>('GET', '/sessions')
    const tagged = raw.map((s) => this.tagSession(node, s))
    const stale = node.mirror.sync(tagged, before)
    for (const id of stale) {
      if (this.sessionToNode.get(id) === nodeId) this.sessionToNode.delete(id)
      this.opts.callbacks.onRemoved(id, nodeId)
    }
    for (const s of tagged) {
      this.sessionToNode.set(s.id, nodeId)
      if (!before.has(s.id)) this.opts.callbacks.onSession(undefined, s, nodeId)
    }
    return [...node.mirror.known.values()]
  }

  async resyncProjects(nodeId: string): Promise<Project[]> {
    const node = this.nodes.get(nodeId)
    if (!node) return []
    const raw = await node.transport.api<Project[]>('GET', '/projects').catch(() => [] as Project[])
    node.projects = raw.map((p) => this.tagProject(node, p))
    this.opts.callbacks.onProjectsChanged(this.allProjects())
    return node.projects
  }

  async resyncAll(): Promise<Session[]> {
    await Promise.all([...this.nodes.keys()].map((id) => this.resyncNode(id).catch(() => [])))
    await Promise.all([...this.nodes.keys()].map((id) => this.resyncProjects(id).catch(() => [])))
    return this.allSessions()
  }

  /** Pair a new remote Tailscale node from an `atlas://pair?...` URI. */
  async addRemoteFromUri(uri: string, deviceName?: string): Promise<NodeState> {
    const { url, token, node } = await claimPairUri(uri, deviceName)
    return this.saveAndConnectRemote({ id: node.id, name: node.name, url, token, identity: node })
  }

  /** Pair a new remote Tailscale node from explicit URL + one-time code (also used by tests). */
  async addRemoteManual(url: string, code: string, deviceName?: string): Promise<NodeState> {
    const claimed = await claimRemotePairing({
      url,
      code,
      deviceName,
      allowLoopbackHttp: this.opts.allowLoopbackHttp === true,
      extraHeaders: this.opts.extraHeaders
    })
    return this.saveAndConnectRemote({ id: claimed.node.id, name: claimed.node.name, url, token: claimed.token, identity: claimed.node })
  }

  private async saveAndConnectRemote(opts: {
    id: string
    name: string
    url: string
    token: string
    identity: NodeIdentity
  }): Promise<NodeState> {
    const saved = await this.store.upsert({ id: opts.id, name: opts.name, url: opts.url, token: opts.token })
    const managed = this.registerRemote(saved)
    managed.state.identity = opts.identity
    if (this.started) this.attachFollower(managed)
    this.opts.callbacks.onNodesChanged(this.listNodes())
    return { ...managed.state }
  }

  async renameRemote(nodeId: string, name: string): Promise<NodeState | null> {
    if (nodeId === LOCAL_NODE_ID) throw new Error('Rename the local node via Remote settings')
    const updated = await this.store.rename(nodeId, name)
    if (!updated) return null
    const managed = this.nodes.get(nodeId)
    if (managed) {
      managed.state.name = updated.name
      for (const [sid, s] of managed.mirror.known) {
        const next = { ...s, nodeName: updated.name }
        managed.mirror.known.set(sid, next)
        this.opts.callbacks.onSession(s, next, nodeId)
      }
      this.opts.callbacks.onNodesChanged(this.listNodes())
      return { ...managed.state }
    }
    return null
  }

  async removeRemote(nodeId: string): Promise<boolean> {
    if (nodeId === LOCAL_NODE_ID) throw new Error('Cannot remove the local node')
    const managed = this.nodes.get(nodeId)
    if (managed) {
      managed.stopFollow?.()
      managed.stopFollow = null
      for (const sid of [...managed.mirror.known.keys()]) {
        managed.mirror.forget(sid)
        if (this.sessionToNode.get(sid) === nodeId) this.sessionToNode.delete(sid)
        this.opts.callbacks.onRemoved(sid, nodeId)
      }
      this.nodes.delete(nodeId)
    }
    const removed = await this.store.remove(nodeId)
    this.opts.callbacks.onProjectsChanged(this.allProjects())
    this.opts.callbacks.onNodesChanged(this.listNodes())
    return !!removed
  }

  /**
   * Generate a one-time multi-node bundle URI (`atlas://bundle?...`) across all online nodes that have
   * Tailscale Serve enabled, so scanning one QR code from Android pairs every node in the mesh.
   */
  async exportAndroidBundle(label = 'Android'): Promise<{ uri: string; count: number; skipped: string[] }> {
    const bundleNodes: BundleNode[] = []
    const skipped: string[] = []
    for (const node of this.nodes.values()) {
      if (node.state.status !== 'online') {
        skipped.push(`${node.state.name} (offline)`)
        continue
      }
      try {
        const offer = await node.transport.api<PairOffer>('POST', '/remote/pair', { name: label }, 8000)
        bundleNodes.push({ url: offer.url, code: offer.code, nodeId: offer.nodeId, name: offer.name })
      } catch (e) {
        skipped.push(`${node.state.name} (${(e as Error).message})`)
      }
    }
    if (!bundleNodes.length) throw new Error('No online nodes have Tailscale remote access enabled yet.')
    return { uri: formatBundleUri(bundleNodes), count: bundleNodes.length, skipped }
  }
}
