// Tests for Tailscale remote types, node identity, Tailscale CLI parsing, auth store, and loopback RemoteServer.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import WebSocket, { WebSocketServer } from 'ws'
import {
  DEFAULT_REMOTE_CONFIG,
  DEFAULT_REMOTE_PORT,
  DEFAULT_SERVE_PORT,
  formatBundleUri,
  formatPairUri,
  isTailscaleUrl,
  normalizeTailscaleUrl,
  parseBundleUri,
  parsePairUri,
  parseRemoteConfig,
  patchRemoteConfig,
  tailscaleHttpsUrl,
  TOKEN_PREFIX
} from '../shared/remote.mts'
import { loadNodeId } from '../daemon/node.mts'
import { RemoteAuthStore } from '../daemon/remote-auth.mts'
import { RemoteServer } from '../daemon/remote-server.mts'
import { inspectTailscale, isServeActiveForPort, type TailscaleRunner } from '../daemon/tailscale.mts'

function reqJson(
  port: number,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) }
      },
      (res) => {
        let raw = ''
        res.on('data', (c) => (raw += c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} }))
      }
    )
    req.on('error', reject)
    req.end(opts.body !== undefined ? JSON.stringify(opts.body) : undefined)
  })
}

test('shared/remote: Tailscale URL checks, config parsing, and pairing URIs', () => {
  assert.equal(tailscaleHttpsUrl('workstation.tail1234.ts.net.', DEFAULT_SERVE_PORT), 'https://workstation.tail1234.ts.net:8443')
  assert.equal(tailscaleHttpsUrl('workstation.tail1234.ts.net.', 443), 'https://workstation.tail1234.ts.net')

  assert.equal(isTailscaleUrl('https://box.tail1234.ts.net:8443'), true)
  assert.equal(isTailscaleUrl('https://box.tail1234.ts.net'), true)
  assert.equal(isTailscaleUrl('http://box.tail1234.ts.net:8443'), false)
  assert.equal(isTailscaleUrl('https://100.64.0.1:8443'), false)
  assert.equal(isTailscaleUrl('https://example.com:8443'), false)
  assert.equal(isTailscaleUrl('https://ts.net'), false)

  assert.equal(normalizeTailscaleUrl('https://Box.Tail1234.ts.net:443/'), 'https://box.tail1234.ts.net')
  assert.throws(() => normalizeTailscaleUrl('http://box.tail1234.ts.net'))

  const def = parseRemoteConfig(undefined)
  assert.deepEqual(def, DEFAULT_REMOTE_CONFIG)
  assert.equal(def.port, DEFAULT_REMOTE_PORT)
  assert.equal(def.servePort, DEFAULT_SERVE_PORT)

  const patched = patchRemoteConfig(def, { enabled: true, servePort: 443, allowedUsers: ['Alice@Example.com', 'alice@example.com'], name: 'Workstation' })
  assert.equal(patched.enabled, true)
  assert.equal(patched.servePort, 443)
  assert.deepEqual(patched.allowedUsers, ['alice@example.com'])
  assert.equal(patched.name, 'Workstation')
  assert.throws(() => patchRemoteConfig(def, { port: 80 }))

  const uri = formatPairUri({
    url: 'https://box.tail1234.ts.net:8443',
    code: 'secret-code-123',
    nodeId: '11111111-2222-3333-4444-555555555555',
    name: 'Workstation'
  })
  assert.deepEqual(parsePairUri(uri), {
    v: 1,
    url: 'https://box.tail1234.ts.net:8443',
    code: 'secret-code-123',
    nodeId: '11111111-2222-3333-4444-555555555555',
    name: 'Workstation'
  })
  assert.equal(parsePairUri('atlas://pair?v=1&url=https://evil.com&code=x&nodeId=y&name=z'), null)

  const bundle = formatBundleUri([
    { url: 'https://a.tail1234.ts.net:8443', code: 'c1', nodeId: 'id-1', name: 'Node A' },
    { url: 'https://b.tail1234.ts.net:8443', code: 'c2', nodeId: 'id-2', name: 'Node B' }
  ])
  assert.equal(parseBundleUri(bundle)?.nodes.length, 2)
})

test('daemon/node: loadNodeId persists a stable UUIDv4 across loads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'larp-node-'))
  try {
    const file = join(dir, 'node.json')
    const id1 = await loadNodeId(file)
    const id2 = await loadNodeId(file)
    assert.equal(id1, id2)
    assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('daemon/tailscale: parses status, peers, serve status, and missing binary', async () => {
  const serveJson = JSON.stringify({
    TCP: { '8443': { HTTPS: true } },
    Web: { 'box.tail1234.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:7433' } } } }
  })
  assert.equal(isServeActiveForPort(serveJson, 7433, 8443), true)
  assert.equal(isServeActiveForPort(serveJson, 7434, 8443), false)
  assert.equal(isServeActiveForPort(serveJson, 7433, 443), false)

  const mockRun: TailscaleRunner = async (args) => {
    if (args[0] === 'status') {
      return {
        error: null,
        stderr: '',
        stdout: JSON.stringify({
          BackendState: 'Running',
          User: { '42': { LoginName: 'dev@example.com' } },
          Self: { DNSName: 'box.tail1234.ts.net.', HostName: 'box', OS: 'linux', TailscaleIPs: ['100.64.0.1'], UserID: 42 },
          Peer: {
            k1: { DNSName: 'srv.tail1234.ts.net.', HostName: 'srv', OS: 'linux', Online: true, TailscaleIPs: ['100.64.0.2'], UserID: 42 },
            k2: { DNSName: 'phone.tail1234.ts.net.', HostName: 'phone', OS: 'android', Online: false, TailscaleIPs: ['100.64.0.3'], UserID: 42 }
          }
        })
      }
    }
    return { error: null, stderr: '', stdout: serveJson }
  }
  const inspected = await inspectTailscale({ port: 7433, servePort: 8443, run: mockRun })
  assert.equal(inspected.info.running, true)
  assert.equal(inspected.info.dnsName, 'box.tail1234.ts.net')
  assert.equal(inspected.info.userLogin, 'dev@example.com')
  assert.equal(inspected.info.serveActive, true)
  assert.deepEqual(
    inspected.peers.map((p) => [p.hostName, p.self, p.online]),
    [
      ['box', true, true],
      ['srv', false, true],
      ['phone', false, false]
    ]
  )

  const missingRun: TailscaleRunner = async () => ({
    error: Object.assign(new Error('not found'), { code: 'ENOENT' }),
    stdout: '',
    stderr: ''
  })
  const missing = await inspectTailscale({ run: missingRun })
  assert.equal(missing.info.installed, false)
  assert.equal(missing.info.running, false)
})

test('daemon/remote-server: enforces Tailscale identity, pairing, bearer auth, and WebSocket revocation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'larp-remote-'))
  const authFile = join(dir, 'remote.json')
  let clock = 1_700_000_000_000
  const auth = new RemoteAuthStore(authFile, () => clock)
  await auth.load()

  const cfg = patchRemoteConfig(DEFAULT_REMOTE_CONFIG, { enabled: true })
  const wss = new WebSocketServer({ noServer: true })
  const server = new RemoteServer({
    auth,
    getConfig: () => cfg,
    getSelfUser: () => 'alice@example.com',
    onHttp: async (req, res, ctx) => {
      const url = new URL(req.url ?? '/', 'http://larp')
      if (req.method === 'POST' && url.pathname === '/remote/pair/claim') {
        let raw = ''
        for await (const c of req) raw += c
        const b = JSON.parse(raw) as { code: string; deviceName: string }
        const claimed = await auth.claimPairCode(b.code, b.deviceName, ctx.userLogin)
        if (!claimed.ok) {
          res.writeHead(claimed.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: claimed.error }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ token: claimed.token, client: claimed.client }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, client: ctx.client?.name ?? null, user: ctx.userLogin }))
    },
    onUpgrade: (req, socket, head, _ctx, trackWs) => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        trackWs(ws)
        ws.send(JSON.stringify({ hello: true }))
      })
    }
  })

  try {
    await server.start(0)
    const port = server.port!
    assert.ok(port > 0)

    // 1. Missing Tailscale user header -> 403
    assert.equal((await reqJson(port, 'GET', '/sessions')).status, 403)
    // 2. Wrong Tailscale user -> 403
    assert.equal((await reqJson(port, 'GET', '/sessions', { headers: { 'tailscale-user-login': 'bob@example.com' } })).status, 403)
    // 3. Funnel header -> 403
    assert.equal(
      (await reqJson(port, 'GET', '/sessions', { headers: { 'tailscale-user-login': 'alice@example.com', 'tailscale-funnel-request': '1' } })).status,
      403
    )
    // 4. x-larp-caller -> 403
    assert.equal(
      (await reqJson(port, 'GET', '/sessions', { headers: { 'tailscale-user-login': 'alice@example.com', 'x-larp-caller': 'sess-1' } })).status,
      403
    )
    // 5. Valid Tailscale user but no bearer token -> 401
    assert.equal((await reqJson(port, 'GET', '/sessions', { headers: { 'tailscale-user-login': 'alice@example.com' } })).status, 401)

    // 6. Mint pairing code and claim it
    const { code } = auth.createPairCode('Phone')
    const claimed = await reqJson(port, 'POST', '/remote/pair/claim', {
      headers: { 'tailscale-user-login': 'alice@example.com' },
      body: { code, deviceName: 'Pixel 9' }
    })
    assert.equal(claimed.status, 200)
    const token = String(claimed.data.token)
    const client = claimed.data.client as { id: string; name: string }
    assert.ok(token.startsWith(TOKEN_PREFIX))
    assert.equal(client.name, 'Pixel 9')

    // 7. Token is hashed on disk, never stored in plaintext
    const disk = await readFile(authFile, 'utf8')
    assert.ok(!disk.includes(token))

    // 8. Reusing the same one-time code fails with 401
    const reuse = await reqJson(port, 'POST', '/remote/pair/claim', {
      headers: { 'tailscale-user-login': 'alice@example.com' },
      body: { code, deviceName: 'Replay' }
    })
    assert.equal(reuse.status, 401)

    // 9. Expired code fails with 401
    const expiring = auth.createPairCode('Short', 1000)
    clock += 2000
    const expired = await reqJson(port, 'POST', '/remote/pair/claim', {
      headers: { 'tailscale-user-login': 'alice@example.com' },
      body: { code: expiring.code, deviceName: 'Late' }
    })
    assert.equal(expired.status, 401)

    // 10. Authenticated HTTP request succeeds
    const authed = await reqJson(port, 'GET', '/sessions', {
      headers: { 'tailscale-user-login': 'alice@example.com', authorization: `Bearer ${token}` }
    })
    assert.equal(authed.status, 200)
    assert.equal(authed.data.client, 'Pixel 9')

    // 11. Reloading auth store from disk still verifies token
    const reloaded = new RemoteAuthStore(authFile, () => clock)
    await reloaded.load()
    assert.equal(reloaded.verifyBearer(token)?.id, client.id)

    // 12. Authenticated WebSocket receives message and closes with 4001 on revoke
    const ws = new WebSocket(`ws://127.0.0.1:${port}/events`, {
      headers: { 'tailscale-user-login': 'alice@example.com', authorization: `Bearer ${token}` }
    })
    const firstMsg = await new Promise<string>((resolve, reject) => {
      ws.once('message', (d) => resolve(String(d)))
      ws.once('error', reject)
    })
    assert.deepEqual(JSON.parse(firstMsg), { hello: true })

    const closed = new Promise<number>((resolve) => ws.once('close', (c) => resolve(c)))
    assert.equal(await auth.revokeClient(client.id), true)
    server.disconnectClient(client.id)
    assert.equal(await closed, 4001)

    // 13. Revoked token is rejected on subsequent HTTP requests
    const afterRevoke = await reqJson(port, 'GET', '/sessions', {
      headers: { 'tailscale-user-login': 'alice@example.com', authorization: `Bearer ${token}` }
    })
    assert.equal(afterRevoke.status, 401)
  } finally {
    await server.stop()
    await rm(dir, { recursive: true, force: true })
  }
})
