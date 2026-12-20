// The newest transcript page, older pages on request, and new messages as they arrive. Android fetches pictures
// separately. The desktop OMP view keeps the full item data.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import WebSocket from 'ws'
import type { TranscriptItem, TranscriptPage } from '../shared/protocol.ts'
import { daemonWs } from '../shared/ipc.mts'
import { fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

const fake = fakeCli(tmp, {})
const configDir = join(tmp, 'claude-config')
const dir = join(tmp, 'repo')
const at = '2026-12-19T00:00:00.000Z'
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const { runDaemon } = await import('../daemon/daemon.mts')
const { STATE } = await import('../daemon/state.mts')
const { transcriptPath } = await import('../daemon/transcript.mts')

const sockets: WebSocket[] = []
after(() => {
  for (const w of sockets) w.close()
  return rmTmp(tmp)
})

const say = (i: number): string => JSON.stringify({ type: 'assistant', uuid: `m${i}`, timestamp: at, message: { content: `line ${i} ${'x'.repeat(900)}` } }) + '\n'
const COUNT = 1000
const path = transcriptPath(dir, 's1', configDir)
for (const d of [dir, dirname(path), STATE, join(tmp, 'config', 'larp')]) mkdirSync(d, { recursive: true })
writeFileSync(join(tmp, 'config', 'larp', 'config.json'), JSON.stringify({ claude: fake.command, args: fake.args, remoteControl: false, accounts: [{ id: 'test', name: 'Test', provider: 'claude', configDir }] }))
const session = { dir, configDir, createdAt: at, activeAt: at, status: 'waiting', running: false, key: null, remote: null }
writeFileSync(join(STATE, 'sessions.json'), JSON.stringify([
  { ...session, id: 's1', name: 'One' },
  { ...session, id: 's2', name: 'OMP', agent: 'omp' }
]))
const ompPath = join(STATE, 's2.omp.jsonl')
const ompLine = (item: TranscriptItem): string => JSON.stringify(item) + '\n'
const ompReply = (i: number): string => ompLine({ k: 'assistant', id: `omp-${i}`, at, text: 'x'.repeat(900) })
writeFileSync(ompPath, Array.from({ length: COUNT }, (_, i) => ompReply(i)).join('') +
  ompLine({ k: 'usage', id: 'usage', at, context: 100, model: 'omp-test' }) +
  ompLine({ k: 'user', id: 'pic', at, text: 'look', images: [`data:image/png;base64,${PIXEL}`] }))

writeFileSync(join(dir, 'shot.png'), Buffer.from(PIXEL, 'base64'))
writeFileSync(join(tmp, 'secret.png'), Buffer.from(PIXEL, 'base64'))
writeFileSync(
  path,
  Array.from({ length: COUNT }, (_, i) => say(i)).join('') +
    JSON.stringify({ type: 'user', uuid: 'pic', timestamp: at, message: { content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PIXEL } }] } }) + '\n'
)

const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))
function get(url: string): Promise<{ code: number; type: string; body: Buffer }> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: process.env.LARP_SOCKET!, path: url }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => ok({ code: res.statusCode ?? 0, type: String(res.headers['content-type']), body: Buffer.concat(chunks) }))
    })
    req.on('error', fail)
    req.end()
  })
}
/** Opens a socket; `next` gives its messages one by one. */
function open(url: string): { ws: WebSocket; next: () => Promise<TranscriptPage | TranscriptItem[]> } {
  const ws = daemonWs(process.env.LARP_SOCKET!, url)
  sockets.push(ws)
  const got: (TranscriptPage | TranscriptItem[])[] = []
  ws.on('message', (d) => got.push(JSON.parse(d.toString())))
  return {
    ws,
    next: async () => {
      for (let i = 0; i < 200 && !got.length; i++) await sleep(30)
      assert.ok(got.length, 'a message came')
      return got.shift()!
    }
  }
}

await runDaemon()
for (let i = 0; i < 200 && !(await get('/version').then((r) => r.code === 200, () => false)); i++) await sleep(30)

test('the newest page, older pages, then live lines', async () => {
  const { ws, next } = open('/sessions/s1/transcript?page=50')
  let page = (await next()) as TranscriptPage
  assert.deepEqual([page.t, page.older, page.items.at(-1)?.k], ['page', false, 'user'])
  assert.ok(page.items.length < COUNT / 2 && page.before)
  const ids = page.items.filter((x) => x.k === 'assistant').map((x) => x.id)
  while (page.before) {
    ws.send(JSON.stringify({ t: 'older', before: page.before }))
    page = (await next()) as TranscriptPage
    assert.equal(page.older, true)
    ids.unshift(...page.items.map((x) => x.id))
  }
  assert.deepEqual(ids, Array.from({ length: COUNT }, (_, i) => `m${i}`))
  appendFileSync(path, say(COUNT))
  assert.deepEqual(((await next()) as TranscriptItem[]).map((x) => x.id), [`m${COUNT}`])
})

test('pictures of a page come over HTTP, files outside the session do not', async () => {
  const page = (await open('/sessions/s1/transcript?page=50').next()) as TranscriptPage
  const pic = page.items.find((x) => x.k === 'user')
  assert.ok(pic?.k === 'user' && pic.images?.length === 1 && pic.images[0].startsWith('inline:'))
  const media = (ref: string): ReturnType<typeof get> => get(`/sessions/s1/media?ref=${encodeURIComponent(ref)}`)
  const inline = await media(pic.images[0])
  assert.deepEqual([inline.code, inline.type, inline.body.toString('base64')], [200, 'image/png', PIXEL])
  assert.equal((await media('shot.png')).code, 200)
  assert.equal((await media(join(tmp, 'secret.png'))).code, 403)
  assert.equal((await media('inline:nothing')).code, 404)
})

test('without ?page= the whole transcript comes as one list', async () => {
  const items = (await open('/sessions/s1/transcript').next()) as TranscriptItem[]
  assert.ok(Array.isArray(items) && items.length > COUNT)
  const pic = items.find((x) => x.k === 'user')
  assert.ok(pic?.k === 'user' && pic.images?.[0].startsWith('data:image/png'))
})

test('desktop OMP pages keep usage and inline pictures and stream new messages', async () => {
  const { ws, next } = open('/sessions/s2/transcript?page=120&view=desktop')
  const latest = (await next()) as TranscriptPage
  assert.equal(latest.older, false)
  assert.ok(latest.before && latest.items.length < COUNT)
  assert.ok(latest.items.some((x) => x.k === 'usage' && x.context === 100))
  const pic = latest.items.at(-1)
  assert.ok(pic?.k === 'user' && pic.images?.[0] === `data:image/png;base64,${PIXEL}`)

  ws.send(JSON.stringify({ t: 'older', before: latest.before }))
  const older = (await next()) as TranscriptPage
  assert.equal(older.older, true)
  const first = Number(latest.items[0].id.slice('omp-'.length))
  assert.equal(older.items.at(-1)?.id, `omp-${first - 1}`)

  appendFileSync(ompPath, ompReply(COUNT))
  assert.deepEqual(((await next()) as TranscriptItem[]).map((x) => x.id), [`omp-${COUNT}`])
})

test('paged OMP clients receive queue events in history and as live updates', async () => {
  const enqueue = { k: 'queue', id: 'queued', at, op: 'enqueue', text: 'next prompt' } as const
  appendFileSync(ompPath, ompLine(enqueue))
  const { next } = open('/sessions/s2/transcript?page=120')
  const latest = (await next()) as TranscriptPage
  assert.deepEqual(latest.items.at(-1), enqueue)

  const clear = { k: 'queue', id: 'clear', at, op: 'popAll' } as const
  appendFileSync(ompPath, ompLine(clear))
  assert.deepEqual(await next(), [clear])
})
