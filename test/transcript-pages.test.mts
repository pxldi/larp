// A transcript read from its end: pages join without a gap or a double, whatever the line lengths.
import './isolate.mts'
import assert from 'node:assert/strict'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TranscriptItem, TranscriptPage } from '../shared/protocol.ts'
import { InlineImages } from '../daemon/inline-images.mts'
import { followPaged, light, olderRequest, pageSize, readPage } from '../daemon/transcript-pages.mts'

const line = (i: number, text = `message ${i} äöü 🙂`): string =>
  JSON.stringify({ type: i % 2 ? 'assistant' : 'user', uuid: `m${i}`, timestamp: '2026-12-19T00:00:00Z', message: { content: text, model: 'x' } }) + '\n'

async function withFile(run: (path: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'larp-pages-'))
  try {
    await run(join(dir, 't.jsonl'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('pages cover the whole file once, in order', () =>
  withFile(async (path) => {
    const n = 4000
    // Every 50th line is longer than a read step, so lines are cut at many places.
    await writeFile(path, Array.from({ length: n }, (_, i) => line(i, i % 50 === 0 ? 'ü'.repeat(200_000) : undefined)).join(''))
    let page = await readPage(path, 60)
    const ids = page.items.map((x) => x.id)
    assert.ok(page.items.length >= 60 && page.items.length < n / 2)
    assert.equal(ids.at(-1), `m${n - 1}`)
    while (page.before != null) {
      page = await readPage(path, 60, page.before)
      ids.unshift(...page.items.map((x) => x.id))
    }
    assert.deepEqual(ids, Array.from({ length: n }, (_, i) => `m${i}`))
  }))

test('a half-written last line waits for the follower', () =>
  withFile(async (path) => {
    const tail = line(2)
    await writeFile(path, line(0) + line(1) + tail.slice(0, 20))
    const got: (TranscriptPage | TranscriptItem[])[] = []
    const f = followPaged(path, 50, (m) => got.push(m))
    const until = async (count: number): Promise<void> => {
      for (let i = 0; i < 100 && got.length < count; i++) await new Promise((ok) => setTimeout(ok, 50))
      assert.equal(got.length, count)
    }
    await until(1)
    const first = got[0] as TranscriptPage
    assert.deepEqual([first.t, first.items.map((x) => x.id), first.before, first.older], ['page', ['m0', 'm1'], null, false])
    await appendFile(path, tail.slice(20))
    await until(2)
    f.stop()
    assert.deepEqual((got[1] as TranscriptItem[]).map((x) => x.id), ['m2'])
  }))

test('a transcript that does not exist yet is an empty page', async () => {
  assert.deepEqual(await readPage('/nonexistent/t.jsonl', 50), { items: [], before: null, end: 0 })
})

test('a page carries no pictures, token counts or long arguments', () => {
  const at = ''
  const items = light([
    { k: 'user', id: 'u', at, text: 'look', images: ['data:image/png;base64,AAAA', 'file:///a.png'] },
    { k: 'usage', id: 'x', at, context: 1, model: 'm' },
    { k: 'tool', id: 't', at, name: 'Write', tool: 'Write', summary: '', args: { file_path: 'a', content: 'x'.repeat(9000), n: 1 } }
  ])
  assert.equal(items.length, 2)
  assert.deepEqual(items[0].k === 'user' && items[0].images, ['', 'file:///a.png'])
  assert.ok(items[1].k === 'tool' && (items[1].args.content as string).length < 4100 && items[1].args.n === 1)
})

test('what a socket may ask for', () => {
  const size = (q: string): number | null => pageSize(new URL(`http://x/t${q}`))
  assert.deepEqual([size(''), size('?page=80'), size('?page=1'), size('?page=9999'), size('?page=x')], [null, 80, 20, 400, null])
  assert.equal(olderRequest('{"t":"older","before":12}'), 12)
  for (const bad of ['{"t":"older"}', '{"t":"older","before":-1}', '{"t":"older","before":"1"}', 'null', 'x']) assert.equal(olderRequest(bad), null)
})

test('pictures inside a transcript are kept per session, the oldest go first', () => {
  const url = (n: number, size: number): string => `data:image/png;base64,${Buffer.alloc(size, n).toString('base64')}`
  const kept = new InlineImages(250)
  const a = kept.keep('s1', url(1, 100))
  const b = kept.keep('s1', url(2, 100))
  assert.equal(kept.keep('s1', url(1, 100)), a)
  assert.equal(kept.get('s1', a)?.bytes.length, 100)
  assert.equal(kept.get('s2', a), null)
  const c = kept.keep('s1', url(3, 100))
  assert.deepEqual([kept.get('s1', a)?.mime, kept.get('s1', b), kept.get('s1', c)?.mime], ['image/png', null, 'image/png'])
  assert.equal(kept.keep('s1', 'data:image/svg+xml;base64,AAAA'), '')
  kept.forget('s1')
  assert.equal(kept.get('s1', a), null)
})
