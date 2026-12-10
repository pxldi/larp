// sessions.json (daemon/registry.mts): a reader never sees half a file, the last state wins, and a broken file is kept, not emptied.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Registry } from '../daemon/registry.mts'

const dir = mkdtempSync(join(tmpdir(), 'larp-registry-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

test('many saves: every read sees a whole list, and the file ends as the last state', async () => {
  const path = join(dir, 'a.json')
  let list: { id: string; pad: string }[] = []
  const r = new Registry(path, () => list)
  let reads = 0
  let stop = false
  const reader = (async () => {
    while (!stop) {
      if (existsSync(path)) {
        JSON.parse(readFileSync(path, 'utf8'))
        reads++
      }
      await new Promise((res) => setImmediate(res))
    }
  })()
  const saves: Promise<void>[] = []
  for (let i = 0; i < 200; i++) {
    list = [...list, { id: `s${i}`, pad: 'x'.repeat(2000) }]
    saves.push(r.save())
    // Let writes run between the changes, so the reader meets the file while it is being replaced.
    if (i % 10 === 9) await new Promise((res) => setTimeout(res, 1))
  }
  await Promise.all(saves)
  stop = true
  await reader
  // How often the reader got in depends on the machine's load; every read it made parsed.
  void reads
  assert.equal((JSON.parse(readFileSync(path, 'utf8')) as unknown[]).length, 200)
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('a.json.tmp')), [])
})

test('close writes now and drops saves still queued', async () => {
  const path = join(dir, 'b.json')
  let list = [{ id: 'one' }]
  const r = new Registry(path, () => list)
  const pending = r.save()
  list = [{ id: 'one' }, { id: 'two' }]
  r.close()
  await pending
  list = []
  await r.save()
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), [{ id: 'one' }, { id: 'two' }])
})

test('a broken file is moved aside and kept; a missing one is an empty list', async () => {
  const path = join(dir, 'c.json')
  assert.deepEqual(await new Registry(path, () => []).load(), [])
  writeFileSync(path, '[{"id": "half')
  const err = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await new Registry(path, () => []).load(), [])
  } finally {
    console.error = err
  }
  assert.ok(!existsSync(path))
  const aside = readdirSync(dir).find((f) => f.startsWith('c.json.broken-'))
  assert.ok(aside)
  assert.equal(readFileSync(join(dir, aside), 'utf8'), '[{"id": "half')
})
