// Multi-node integration tests: unified project grouping, encrypted node store,
// and NodeManager routing sessions across a local Unix socket daemon and a paired remote daemon.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { LOCAL_NODE_ID, unifyProjectsByName } from '../shared/nodes.mts'
import { RemoteNodeStore, type TokenCipher } from '../shared/nodes-store.mts'
import type { Session } from '../shared/protocol.ts'
import { DEFAULT_REMOTE_CONFIG, patchRemoteConfig, type NodeIdentity } from '../shared/remote.mts'
import { DEFAULT_CAPABILITIES } from '../daemon/node.mts'
import { RemoteAuthStore } from '../daemon/remote-auth.mts'
import { RemoteServer } from '../daemon/remote-server.mts'
import { NodeManager } from '../src/main/nodes.ts'

function makeSession(id: string, name: string, dir: string): Session {
  return {
    id,
    key: null,
    name,
    dir,
    prompt: null,
    createdAt: new Date().toISOString(),
    status: 'waiting',
    statusAt: null,
    running: true,
    remote: null
  }
}

test('shared/nodes: unifyProjectsByName merges matching project names across nodes', () => {
  const unified = unifyProjectsByName([
    {
      nodeId: 'local',
      projects: [
        { id: 'p1', name: 'Atlas ADE', order: 0 },
        { id: 'p2', name: 'Notes', order: 1 }
      ]
    },
    {
      nodeId: 'devbox',
      projects: [
        { id: 'p9', name: 'atlas ade', order: 0 },
        { id: 'p10', name: 'HomeLab', order: 1 }
      ]
    }
  ])
  assert.equal(unified.length, 3)
  assert.equal(unified[0].name, 'Atlas ADE')
  assert.equal(unified[0].members.length, 2)
  assert.deepEqual(
    unified.map((g) => g.name),
    ['Atlas ADE', 'Notes', 'HomeLab']
  )
})

test('shared/nodes-store: encrypts tokens on disk when cipher is provided', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'larp-nstore-'))
  try {
    const file = join(dir, 'nodes.json')
    const cipher: TokenCipher = {
      encrypt: (p) => `enc:${Buffer.from(p).toString('base64')}`,
      decrypt: (e) => Buffer.from(e.slice(4), 'base64').toString('utf8')
    }
    const store = new RemoteNodeStore({ file, cipher })
    await store.upsert({
      id: 'node-1',
      name: 'DevBox',
      url: 'https://devbox.tail1234.ts.net:8443',
      token: 'larp_rt_supersecret'
    })
    const raw = await readFile(file, 'utf8')
    assert.ok(!raw.includes('larp_rt_supersecret'))
    assert.ok(raw.includes('tokenEnc'))

    const reloaded = new RemoteNodeStore({ file, cipher })
    const all = await reloaded.load()
    assert.equal(all.length, 1)
    assert.equal(all[0].token, 'larp_rt_supersecret')
    assert.equal(all[0].name, 'DevBox')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('src/main/nodes: NodeManager connects local + paired remote daemon and routes sessions independently', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'larp-nm-'))
  const localSock = join(dir, 'local.sock')
  const nodesFile = join(dir, 'nodes.json')
  const remoteAuthFile = join(dir, 'remote-auth.json')

  const localSession = makeSession('11111111-1111-1111-1111-111111111111', 'Local Chat', '/home/demo/app')
  const remoteSession = makeSession('22222222-2222-2222-2222-222222222222', 'Remote Chat', '/srv/demo/app')

  const localIdentity: NodeIdentity = {
    id: 'aaaa1111-1111-1111-1111-111111111111',
    name: 'Laptop',
    platform: 'linux',
    hostname: 'laptop',
    tailscaleDns: 'laptop.tail1234.ts.net',
    tailscaleUser: 'alice@example.com',
    version: '0.1.0',
    startedAt: new Date().toISOString(),
    capabilities: DEFAULT_CAPABILITIES
  }
  const remoteIdentity: NodeIdentity = {
    id: 'bbbb2222-2222-2222-2222-222222222222',
    name: 'DevBox',
    platform: 'linux',
    hostname: 'devbox',
    tailscaleDns: 'devbox.tail1234.ts.net',
    tailscaleUser: 'alice@example.com',
    version: '0.1.0',
    startedAt: new Date().toISOString(),
    capabilities: DEFAULT_CAPABILITIES
  }

  // 1. Local mock daemon over Unix socket
  const localWss = new WebSocketServer({ noServer: true })
  const localSrv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    if (req.url === '/node/info') return res.end(JSON.stringify(localIdentity))
    if (req.url === '/sessions') return res.end(JSON.stringify([localSession]))
    if (req.url === '/projects') return res.end(JSON.stringify([]))
    if (req.url === `/sessions/${localSession.id}/ping`) return res.end(JSON.stringify({ where: 'local' }))
    res.end(JSON.stringify({}))
  })
  localSrv.on('upgrade', (req, sock, head) => localWss.handleUpgrade(req, sock, head, () => {}))
  await new Promise<void>((ok) => localSrv.listen(localSock, ok))

  // 2. Remote mock daemon behind RemoteServer (auth + Tailscale user header)
  const remoteAuth = new RemoteAuthStore(remoteAuthFile)
  await remoteAuth.load()
  const remoteCfg = patchRemoteConfig(DEFAULT_REMOTE_CONFIG, { enabled: true })
  const remoteWss = new WebSocketServer({ noServer: true })
  const remoteSrv = new RemoteServer({
    auth: remoteAuth,
    getConfig: () => remoteCfg,
    getSelfUser: () => 'alice@example.com',
    onHttp: async (req, res, ctx) => {
      if (req.method === 'POST' && req.url === '/remote/pair/claim') {
        let raw = ''
        for await (const c of req) raw += c
        const b = JSON.parse(raw) as { code: string; deviceName: string }
        const claimed = await remoteAuth.claimPairCode(b.code, b.deviceName, ctx.userLogin)
        if (!claimed.ok) {
          res.writeHead(claimed.status, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ error: claimed.error }))
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ token: claimed.token, client: claimed.client, node: remoteIdentity }))
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/node/info') return res.end(JSON.stringify(remoteIdentity))
      if (req.url === '/sessions') return res.end(JSON.stringify([remoteSession]))
      if (req.url === '/projects') return res.end(JSON.stringify([]))
      if (req.url === `/sessions/${remoteSession.id}/ping`) return res.end(JSON.stringify({ where: 'remote' }))
      res.end(JSON.stringify({}))
    },
    onUpgrade: (req, sock, head, _ctx, trackWs) => remoteWss.handleUpgrade(req, sock, head, (ws) => trackWs(ws))
  })
  await remoteSrv.start(0)

  const removedIds: string[] = []
  const manager = new NodeManager({
    localSocket: localSock,
    nodesFile,
    allowLoopbackHttp: true,
    extraHeaders: { 'tailscale-user-login': 'alice@example.com' },
    callbacks: {
      onNodesChanged: () => {},
      onSession: () => {},
      onRemoved: (id) => removedIds.push(id),
      onProjectsChanged: () => {},
      onDaemonEvent: () => {},
      onLocalUp: () => {}
    }
  })

  try {
    await manager.start()
    const { code } = remoteAuth.createPairCode('Desktop')
    const added = await manager.addRemoteManual(`http://127.0.0.1:${remoteSrv.port}`, code, 'Laptop Desktop')
    assert.equal(added.id, remoteIdentity.id)

    await manager.resyncAll()
    const all = manager.allSessions()
    assert.equal(all.length, 2)
    assert.equal(manager.nodeIdOfSession(localSession.id), LOCAL_NODE_ID)
    assert.equal(manager.nodeIdOfSession(remoteSession.id), remoteIdentity.id)

    // Session-scoped API calls route transparently to the exact owning daemon
    const p1 = await manager.transportForSession(localSession.id).api<{ where: string }>('GET', `/sessions/${localSession.id}/ping`)
    const p2 = await manager.transportForSession(remoteSession.id).api<{ where: string }>('GET', `/sessions/${remoteSession.id}/ping`)
    assert.equal(p1.where, 'local')
    assert.equal(p2.where, 'remote')

    // Removing the remote node removes only the remote session, leaving the local session untouched
    await manager.removeRemote(remoteIdentity.id)
    assert.ok(removedIds.includes(remoteSession.id))
    assert.ok(!removedIds.includes(localSession.id))
    assert.equal(manager.allSessions().length, 1)
    assert.equal(manager.allSessions()[0].id, localSession.id)
  } finally {
    manager.stop()
    await remoteSrv.stop()
    localSrv.closeAllConnections()
    await new Promise<void>((ok) => localSrv.close(() => ok()))
    await rm(dir, { recursive: true, force: true })
  }
})
