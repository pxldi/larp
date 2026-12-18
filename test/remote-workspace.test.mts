// Tests for Phase 2 daemonized capabilities: media upload/range-streaming, remote folder browser,
// and SessionWorkspace HTTP routes (files, media access boundary, reviews).
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { DaemonEvent, Session } from '../shared/protocol.ts'
import { parseByteRange, saveUploadedImage, streamMediaFile } from '../daemon/media.mts'
import { browseDirectory } from '../daemon/repos.mts'
import { SessionWorkspace } from '../daemon/session-files-routes.mts'

function reqRaw(
  port: number,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: string | Buffer } = {}
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: opts.headers, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end(opts.body)
  })
}

test('daemon/media: saves uploaded images, validates MIME, and streams byte ranges', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'larp-media-'))
  try {
    const saved = await saveUploadedImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]), 'image/png', dir)
    assert.ok(saved.path.startsWith(dir) && saved.path.endsWith('.png'))
    assert.equal(saved.mime, 'image/png')
    assert.equal(saved.size, 8)

    await assert.rejects(() => saveUploadedImage(Buffer.from('hi'), 'text/plain', dir), /unsupported image type/)
    await assert.rejects(() => saveUploadedImage(Buffer.alloc(0), 'image/png', dir), /empty/)

    assert.deepEqual(parseByteRange('bytes=0-3', 10), { start: 0, end: 3 })
    assert.deepEqual(parseByteRange('bytes=4-', 10), { start: 4, end: 9 })
    assert.deepEqual(parseByteRange('bytes=-3', 10), { start: 7, end: 9 })
    assert.equal(parseByteRange('bytes=15-20', 10), null)

    const clip = join(dir, 'clip.mp4')
    await writeFile(clip, Buffer.from('0123456789'))
    const srv = createServer((req, res) => void streamMediaFile(clip, req, res))
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const port = (srv.address() as { port: number }).port
    try {
      const full = await reqRaw(port, 'GET', '/clip')
      assert.equal(full.status, 200)
      assert.equal(full.headers['content-type'], 'video/mp4')
      assert.equal(full.body.toString(), '0123456789')

      const partial = await reqRaw(port, 'GET', '/clip', { headers: { range: 'bytes=2-5' } })
      assert.equal(partial.status, 206)
      assert.equal(partial.headers['content-range'], 'bytes 2-5/10')
      assert.equal(partial.body.toString(), '2345')

      const oob = await reqRaw(port, 'GET', '/clip', { headers: { range: 'bytes=50-60' } })
      assert.equal(oob.status, 416)
    } finally {
      srv.closeAllConnections()
      await new Promise<void>((ok) => srv.close(() => ok()))
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('daemon/repos: browseDirectory lists subdirectories, flags git repos, and hides dotfiles by default', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'larp-browse-'))
  try {
    await mkdir(join(dir, 'alpha', '.git'), { recursive: true })
    await mkdir(join(dir, 'beta'), { recursive: true })
    await mkdir(join(dir, '.secret'), { recursive: true })
    await writeFile(join(dir, 'readme.txt'), 'not a directory')

    const listed = await browseDirectory(dir, { home: dir })
    assert.deepEqual(
      listed.entries.map((e) => [e.name, e.isGit]),
      [
        ['alpha', true],
        ['beta', false]
      ]
    )
    const withHidden = await browseDirectory(dir, { home: dir, showHidden: true })
    assert.ok(withHidden.entries.some((e) => e.name === '.secret'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('daemon/session-files-routes: serves files, enforces media access boundary, and manages reviews', async () => {
  const root = await mkdtemp(join(tmpdir(), 'larp-ws-'))
  const sessionDir = join(root, 'repo')
  const outsideDir = join(root, 'outside')
  const stateDir = join(root, 'state')
  await mkdir(sessionDir, { recursive: true })
  await mkdir(outsideDir, { recursive: true })
  await writeFile(join(sessionDir, 'hello.ts'), 'export const x = 42\n')
  await writeFile(join(sessionDir, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  await writeFile(join(outsideDir, 'secret.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

  const session: Session = {
    id: '11111111-2222-3333-4444-555555555555',
    key: null,
    name: 'Test',
    dir: sessionDir,
    prompt: null,
    createdAt: new Date().toISOString(),
    status: 'waiting',
    statusAt: null,
    running: true,
    remote: null
  }
  const emitted: DaemonEvent[] = []
  const ws = new SessionWorkspace({
    getSession: (id) => (id === session.id ? session : undefined),
    say: async () => {},
    emit: (e) => emitted.push(e),
    stateDir
  })

  const srv = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://larp')
    const parts = url.pathname.split('/').filter(Boolean)
    const readJson = async (): Promise<Record<string, unknown>> => {
      let raw = ''
      for await (const c of req) raw += c
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    }
    const sendJson = (r: typeof res, code: number, data: unknown): void => {
      r.writeHead(code, { 'content-type': 'application/json' })
      r.end(JSON.stringify(data))
    }
    try {
      const handled = await ws.handle(session, parts, url, req, res, readJson, sendJson)
      if (!handled) sendJson(res, 404, { error: 'not found' })
    } catch (e) {
      sendJson(res, 400, { error: (e as Error).message })
    }
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const port = (srv.address() as { port: number }).port

  try {
    // 1. Read file inside session folder
    const readRes = await reqRaw(port, 'GET', `/files/read?ref=${encodeURIComponent('hello.ts')}`)
    assert.equal(readRes.status, 200)
    const fileView = JSON.parse(readRes.body.toString()) as { kind: string; text: string }
    assert.equal(fileView.kind, 'text')
    assert.match(fileView.text, /42/)

    // 2. Tree listing
    const treeRes = await reqRaw(port, 'POST', '/files/tree', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dirs: [''], fresh: true })
    })
    assert.equal(treeRes.status, 200)
    const tree = JSON.parse(treeRes.body.toString()) as { children: Record<string, { name: string }[]> }
    assert.ok(tree.children[''].some((e) => e.name === 'hello.ts'))

    // 3. Media inside session folder -> 200; outside -> 403
    const okMedia = await reqRaw(port, 'GET', `/media?ref=${encodeURIComponent('shot.png')}`)
    assert.equal(okMedia.status, 200)
    assert.equal(okMedia.headers['content-type'], 'image/png')

    const deniedMedia = await reqRaw(port, 'GET', `/media?ref=${encodeURIComponent(join(outsideDir, 'secret.png'))}`)
    assert.equal(deniedMedia.status, 403)

    // 4. Reviews PUT / GET / DELETE emit DaemonEvent
    const now = Date.now()
    const rev = {
      v: 1,
      id: 'rv-1234',
      session: session.id,
      root: sessionDir,
      vcs: 'git',
      range: { kind: 'worktree', from: 'a'.repeat(40), to: null, label: 'Working tree' },
      created: now,
      updated: now,
      comments: [],
      viewed: {}
    }
    const putRev = await reqRaw(port, 'PUT', '/reviews', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(rev)
    })
    assert.equal(putRev.status, 200)
    assert.ok(emitted.some((e) => e.type === 'reviews' && e.session === session.id))

    const listRev = await reqRaw(port, 'GET', '/reviews')
    assert.equal(JSON.parse(listRev.body.toString()).length, 1)

    const delRev = await reqRaw(port, 'DELETE', '/reviews/rv-1234')
    assert.equal(delRev.status, 200)
    const afterDel = await reqRaw(port, 'GET', '/reviews')
    assert.equal(JSON.parse(afterDel.body.toString()).length, 0)
  } finally {
    ws.stop()
    srv.closeAllConnections()
    await new Promise<void>((ok) => srv.close(() => ok()))
    await rm(root, { recursive: true, force: true })
  }
})
