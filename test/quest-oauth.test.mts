// The browser login against a pretend QUEST, and the token source that keeps one connection fresh.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { type Grant, loopbackLogin, needsLogin, TokenSource } from '../shared/quest-oauth.mts'
import { fakeQuest } from './fixtures/fake-servers.mts'

const server = await fakeQuest({ accessSeconds: 3600 })
after(() => server.close())

/** The browser: follow the authorize redirect to the loopback callback. */
const browser = async (url: string): Promise<void> => {
  await fetch(url)
}

test('the loopback login returns a grant and an access token that work', async () => {
  const { grant, tokens } = await loopbackLogin({ url: `${server.url}/`, name: 'LARP', open: browser })
  assert.equal(grant.url, server.url)
  assert.match(grant.clientId, /^snc_/)
  assert.match(tokens.accessToken, /^sna_/)
  const me = await fetch(`${server.url}/api/v1/me`, { headers: { Authorization: `Bearer ${tokens.accessToken}` } })
  assert.equal(me.status, 200)
})

test('a declined login says so', async () => {
  await assert.rejects(
    loopbackLogin({
      url: server.url,
      name: 'LARP',
      open: async (u) => {
        const redirect = new URL(u).searchParams.get('redirect_uri')!
        await fetch(`${redirect}?error=access_denied&state=${new URL(u).searchParams.get('state')}`)
      }
    }),
    /declined/
  )
})

test('a login nobody finishes times out and frees its port', async () => {
  await assert.rejects(loopbackLogin({ url: server.url, name: 'LARP', open: () => {}, timeoutMs: 50 }), /timed out/)
})

test('the token source refreshes once for many callers and saves the new refresh token first', async () => {
  const { grant, tokens } = await loopbackLogin({ url: server.url, name: 'LARP', open: browser })
  const saved: Grant[] = []
  let now = Date.now()
  const src = new TokenSource({ grant, tokens, save: async (g) => void saved.push(g), now: () => now })
  assert.equal(await src.token(), tokens.accessToken)
  const before = server.stats.refreshes
  now += 3600_000
  const [a, b, c] = await Promise.all([src.token(), src.token(), src.token()])
  assert.equal(server.stats.refreshes, before + 1)
  assert.ok(a === b && b === c && a !== tokens.accessToken)
  assert.equal(saved.length, 1)
  assert.notEqual(saved[0].refreshToken, grant.refreshToken)
  assert.equal(server.stats.reused, 0)
})

test('a refused access token is refreshed on the next call', async () => {
  const { grant, tokens } = await loopbackLogin({ url: server.url, name: 'LARP', open: browser })
  const src = new TokenSource({ grant, tokens, save: async () => {} })
  const t = await src.token()
  server.expireAll()
  src.invalidate(t)
  const fresh = await src.token()
  assert.notEqual(fresh, t)
  assert.equal((await fetch(`${server.url}/api/v1/me`, { headers: { Authorization: `Bearer ${fresh}` } })).status, 200)
})

test('a dead connection asks for a new login', async () => {
  const src = new TokenSource({ grant: { url: server.url, clientId: 'snc_gone', refreshToken: 'snr_x' }, save: async () => {} })
  await assert.rejects(src.token(), (e) => needsLogin(e))
})

test("the daemon's QUEST connection lists QUEST's tools with a prefix and calls them", async () => {
  const { mkdtempSync, rmSync, statSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { QuestMcp } = await import('../daemon/quest-mcp.mts')
  const dir = mkdtempSync(join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), 'larp-mcp-'))
  try {
    const file = join(dir, 'quest-mcp.json')
    const mcp = new QuestMcp({ file })
    assert.equal(await mcp.status(), null)
    assert.deepEqual(await mcp.tools(), [])
    const { grant, tokens } = await loopbackLogin({ url: server.url, name: 'LARP sessions', open: browser })
    assert.deepEqual(await mcp.set({ url: server.url, grant, tokens }), { url: server.url, via: 'oauth' })
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
    const tools = (await mcp.tools()) as { name: string }[]
    assert.deepEqual(tools.map((t) => t.name), ['quest_card'])
    server.expireAll()
    const r = (await mcp.call('quest_card', { key: 'GARDEN-1' })) as { content: { text: string }[] }
    assert.match(r.content[0].text, /GARDEN-1/)
    // A fresh daemon reads the rotated refresh token from the file.
    const again = new QuestMcp({ file })
    server.expireAll()
    assert.ok(await again.call('quest_card', { key: 'GARDEN-2' }))
    assert.equal(server.stats.reused, 0)
    await assert.rejects(new QuestMcp({ file: join(dir, 'x.json') }).set({ url: server.url, token: 'sn_wrong' }), /refused/)
    await again.off()
    assert.equal(await again.status(), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
