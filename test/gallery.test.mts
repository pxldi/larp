import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gallery, resolveGallery } from '../src/renderer/src/lib/gallery.mts'

test('the gallery includes prompt images, tool images and linked files across turns', async () => {
  const entries = gallery([
    { k: 'user', id: '1', at: '', text: 'See src/test.ts', images: ['data:image/png;base64,QQ=='] },
    { k: 'result', id: '2', at: '', text: '/untrusted.png', ok: true, images: ['data:image/png;base64,Qg=='] },
    { k: 'assistant', id: '3', at: '', text: '![shot](/game/render.png) and /game/render.png' }
  ], [])
  assert.deepEqual(entries, [{ path: '/game/render.png' }, { src: 'data:image/png;base64,Qg==' }, { src: 'data:image/png;base64,QQ==' }])
  const images = await resolveGallery(entries, async () => null, new AbortController().signal)
  assert.equal(images.length, 2)
})

test('the gallery skips missing files, merges aliases and stops on close', async () => {
  const entries = [{ path: 'a.png' }, { path: 'b.png' }, { path: 'missing.png' }]
  const controller = new AbortController()
  const load = async (path: string) => {
    if (path === 'missing.png') throw new Error('gone')
    return 'adfile:///a.png'
  }
  assert.deepEqual(await resolveGallery(entries, load, controller.signal), ['adfile:///a.png'])
  controller.abort()
  assert.deepEqual(await resolveGallery(entries, load, controller.signal), [])
})
