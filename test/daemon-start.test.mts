// The app starts the daemon itself on Windows (no systemd): a detached node process that answers on the named pipe,
// over HTTP and WebSocket. Linux starts it through systemd, which a test must not touch.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { api, ensureDaemon, socket } from '../src/main/daemon-client.ts'
import { rmTmp } from './rm-tmp.mts'

let pid: number | null = null
after(() => {
  if (pid) process.kill(pid)
  return rmTmp(tmp)
})

test('Windows: the app starts a detached daemon on the named pipe', { skip: process.platform !== 'win32' && 'Linux starts the daemon through systemd' }, async () => {
  await ensureDaemon(join(import.meta.dirname, '..'))
  const v = await api<{ version: string; pid: number }>('GET', '/version')
  pid = v.pid
  assert.ok(pid > 0 && pid !== process.pid)
  assert.deepEqual(await api('GET', '/sessions'), [])
  const ws = socket('/events')
  await new Promise<void>((ok, fail) => {
    ws.on('open', ok)
    ws.on('error', fail)
  })
  ws.close()
  assert.ok(existsSync(join(tmp, 'state', 'larp', 'daemon.log')))
})
