import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Session } from '../shared/protocol.ts'
import { rmTmp } from './rm-tmp.mts'

const { runDaemon, SOCKET } = await import('../daemon/daemon.mts')
const { ompInfo } = await import('../daemon/agent-info.mts')
const { STATE } = await import('../daemon/state.mts')
const project = join(tmp, 'project')
const config = join(tmp, 'config', 'larp')
const command = join(tmp, 'fake-omp')
const fixture = fileURLToPath(new URL('./fixtures/omp-rpc.mjs', import.meta.url))
const log = join(tmp, 'rpc.jsonl')
const quote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`

after(() => rmTmp(tmp))

function api<T>(method: string, path: string, data?: unknown, caller?: string): Promise<{ code: number; value: T }> {
  return new Promise((ok, reject) => {
    const headers = { 'content-type': 'application/json', ...(caller ? { 'x-larp-caller': caller } : {}) }
    const req = request({ socketPath: SOCKET, method, path, headers }, (res) => {
      let body = ''
      res.on('data', (chunk) => (body += chunk))
      res.on('end', () => ok({ code: res.statusCode ?? 0, value: JSON.parse(body) as T }))
    })
    req.on('error', reject)
    req.end(data === undefined ? undefined : JSON.stringify(data))
  })
}

async function until<T>(check: () => Promise<T | undefined>): Promise<T> {
  for (const end = Date.now() + 5000; Date.now() < end; ) {
    const result = await check()
    if (result !== undefined) return result
    await new Promise((done) => setTimeout(done, 20))
  }
  throw new Error('timed out waiting for the Oh My Pi session')
}

test('Oh My Pi is a regular session with user-owned approval and a resumable provider thread', { skip: process.platform === 'win32' }, async (t) => {
  await mkdir(project, { recursive: true })
  await mkdir(config, { recursive: true })
  const savedTmp = process.env.TMPDIR
  const savedCodex = process.env.CODEX_HOME
  process.env.TMPDIR = join(tmp, 'temp')
  process.env.CODEX_HOME = join(tmp, 'codex')
  t.after(() => {
    if (savedTmp === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = savedTmp
    if (savedCodex === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = savedCodex
  })
  const visualizations = join(process.env.CODEX_HOME, 'visualizations')
  await mkdir(process.env.TMPDIR, { recursive: true })
  await mkdir(visualizations, { recursive: true })
  const capture = join(visualizations, 'capture.png')
  const clip = join(project, 'clip.mp4')
  const unrelated = join(tmp, 'unrelated.png')
  const outsideLink = join(visualizations, 'outside-link.png')
  await Promise.all([writeFile(capture, 'capture'), writeFile(clip, 'clip'), writeFile(unrelated, 'unrelated')])
  await symlink(unrelated, outsideLink)
  const model = 'mock/test'
  await writeFile(command, `#!/bin/sh
if [ "$1" = models ]; then
  printf '%s\\n' '{"models":[{"provider":"mock","id":"test","name":"Test","thinking":["low","max","persistent","unknown","max",42]}]}'
  exit
fi
export OMP_TEST_LOG=${quote(log)}
export OMP_TEST_REVIEW_PATHS=${quote(JSON.stringify([capture, clip, unrelated, outsideLink, capture]))}
exec ${quote(process.execPath)} ${quote(fixture)} "$@"
`, { mode: 0o700 })
  await writeFile(join(config, 'config.json'), JSON.stringify({ omp: command, remoteControl: false, autoTitles: false }))
  assert.deepEqual((await ompInfo(command)).models, [{ id: model, name: 'Test · mock', efforts: ['low', 'max', 'persistent'] }])

  await runDaemon()
  const started = await api<Session>('POST', '/sessions', { dir: project, agent: 'omp', model, effort: 'persistent', prompt: 'compare' })
  assert.equal(started.code, 201)
  const path = `/sessions/${started.value.id}`
  const session = async (): Promise<Session> => (await api<Session>('GET', path)).value
  const waiting = await until(async () => {
    const s = await session()
    return s.status === 'attention' && s.ompDialog ? s : undefined
  })
  assert.equal(waiting.ompDialog?.id, 'review')
  assert.equal(waiting.ask?.kind, 'permission')
  assert.equal(waiting.live?.model, model)
  const thread = waiting.agentId
  assert.ok(thread)

  assert.equal((await api('POST', '/sessions', { dir: project, parent: waiting.id, agent: 'claude' })).code, 400)
  assert.equal((await api('POST', '/sessions', { dir: project, parent: waiting.id, agent: 'omp' })).code, 400)
  assert.equal((await api('POST', `${path}/send`, { text: 'Allow' })).code, 409)
  assert.equal((await api('POST', `${path}/omp-dialog`, { id: 'review', answer: 'Allow' }, waiting.id)).code, 403)
  assert.equal((await api('POST', `${path}/omp-dialog`, { id: 'review', answer: 'yes' })).code, 409)
  const saved = await until(async () => {
    const sessions = JSON.parse(await readFile(join(STATE, 'sessions.json'), 'utf8')) as Session[]
    return sessions.find((s) => s.id === waiting.id && s.status === 'attention')
  })
  assert.equal('ompDialog' in saved, false)
  const ordinaryAttachment = await api<{ error?: string }>('POST', `${path}/tool/attach_result`, { path: capture }, waiting.id)
  assert.match(ordinaryAttachment.value.error ?? '', /only files in this session's folder/)
  assert.equal((await api('POST', `${path}/omp-dialog`, { id: 'review', answer: 'Allow' })).code, 200)
  const reviewed = await until(async () => {
    const s = await session()
    return s.status === 'waiting' && s.results?.length ? s : undefined
  })
  assert.deepEqual(reviewed.results?.map((result) => [result.path, result.media]), [[capture, 'image'], [clip, 'video']])

  assert.equal((await api('POST', `${path}/kill`)).code, 200)
  await until(async () => !(await session()).running || undefined)
  assert.equal((await api('POST', `${path}/resume`)).code, 200)
  await until(async () => (await readFile(log, 'utf8')).includes(`"--resume","${thread}"`) || undefined)
  assert.equal((await session()).agentId, thread)
  const launches = (await readFile(log, 'utf8')).trim().split('\n').flatMap((line): string[][] => {
    const { args } = JSON.parse(line)
    return Array.isArray(args) ? [args] : []
  })
  assert.deepEqual(launches, [
    ['--mode', 'rpc-ui', '--model', 'mock/test', '--thinking', 'persistent'],
    ['--mode', 'rpc-ui', '--resume', thread]
  ])
  await api('POST', `${path}/kill`)
  await until(async () => !(await session()).running || undefined)
})
