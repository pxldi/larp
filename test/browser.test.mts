import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { addressToUrl, allowedUrl, frameAllowed, isLoopback, localUrls, overlaps, pageLabel, pageUrl, shownUrl, splitLocal, viewBounds } from '../shared/browser.mts'

describe('allowedUrl', () => {
  test('loads http and https pages', () => {
    for (const u of ['https://example.com/', 'http://localhost:5173/', 'http://127.0.0.1:8080/x?y=1', 'http://[::1]:3000/'])
      assert.equal(allowedUrl(u), true, u)
  })
  test('refuses every other scheme', () => {
    for (const u of [
      'file:///etc/passwd',
      'adfile:///home/x/a.png',
      'javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'about:blank',
      'chrome://gpu',
      'devtools://devtools/bundled/inspector.html',
      'mailto:someone@example.com',
      'view-source:https://example.com',
      'blob:https://example.com/1',
      'ws://localhost:5173/',
      'ftp://example.com/'
    ])
      assert.equal(allowedUrl(u), false, u)
  })
  test('refuses credentials in the address and text that is no address', () => {
    assert.equal(allowedUrl('https://user:pass@example.com/'), false)
    assert.equal(allowedUrl('https://user@example.com/'), false)
    assert.equal(allowedUrl('not a url'), false)
    assert.equal(allowedUrl(''), false)
  })
})

describe('frameAllowed', () => {
  test('the page loads web pages and about:blank only', () => {
    assert.equal(frameAllowed('http://localhost:5173/', true), true)
    assert.equal(frameAllowed('about:blank', true), true)
    for (const u of ['about:srcdoc', 'blob:http://localhost:5173/1f2e', 'data:text/html,x', 'file:///etc/passwd', 'adfile:///x.png', 'chrome://gpu'])
      assert.equal(frameAllowed(u, true), false, u)
  })
  test('a frame inside it may also show what the page made', () => {
    for (const u of ['about:srcdoc', 'blob:http://localhost:5173/1f2e', 'data:text/html,x', 'https://example.com/'])
      assert.equal(frameAllowed(u, false), true, u)
    for (const u of ['file:///etc/passwd', 'adfile:///x.png', 'chrome://gpu', 'blob:file:///x', 'devtools://devtools/x', 'javascript:1'])
      assert.equal(frameAllowed(u, false), false, u)
  })
})

describe('isLoopback', () => {
  test('knows the dev server hosts', () => {
    for (const h of ['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]', '0.0.0.0'])
      assert.equal(isLoopback(h), true, h)
  })
  test('and nothing else', () => {
    for (const h of ['example.com', 'localhost.example.com', '128.0.0.1', '192.168.1.2', '10.0.0.1', 'mylocalhost'])
      assert.equal(isLoopback(h), false, h)
  })
})

describe('addressToUrl', () => {
  test('takes full http(s) addresses as they are', () => {
    assert.equal(addressToUrl('https://example.com/docs?q=1#a'), 'https://example.com/docs?q=1#a')
    assert.equal(addressToUrl('  http://localhost:5173  '), 'http://localhost:5173/')
    assert.equal(addressToUrl('HTTPS://Example.COM'), 'https://example.com/')
  })
  test('gives dev servers and IP addresses http, other hosts https', () => {
    assert.equal(addressToUrl('localhost:5173'), 'http://localhost:5173/')
    assert.equal(addressToUrl('localhost'), 'http://localhost/')
    assert.equal(addressToUrl('localhost:3000/api/health'), 'http://localhost:3000/api/health')
    assert.equal(addressToUrl('127.0.0.1:8000'), 'http://127.0.0.1:8000/')
    assert.equal(addressToUrl('[::1]:4000'), 'http://[::1]:4000/')
    assert.equal(addressToUrl('app.localhost:8080'), 'http://app.localhost:8080/')
    assert.equal(addressToUrl('192.168.1.20:8080'), 'http://192.168.1.20:8080/')
    assert.equal(addressToUrl('example.com'), 'https://example.com/')
    assert.equal(addressToUrl('docs.example.com/guide'), 'https://docs.example.com/guide')
    assert.equal(addressToUrl('devbox:3000'), 'https://devbox:3000/')
  })
  test('opens 0.0.0.0 as localhost', () => {
    assert.equal(addressToUrl('0.0.0.0:5173'), 'http://localhost:5173/')
    assert.equal(addressToUrl('http://0.0.0.0:8080/x'), 'http://localhost:8080/x')
  })
  test('refuses other schemes and text that is a search', () => {
    for (const t of [
      '',
      '   ',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,hi',
      'adfile:///tmp/a.png',
      'chrome://settings',
      'about:blank',
      'mailto:x@example.com',
      'how to center a div',
      'wusel',
      'https://user:pw@example.com'
    ])
      assert.equal(addressToUrl(t), null, JSON.stringify(t))
  })
})

describe('pageUrl', () => {
  test('opens chat and terminal links that are web pages', () => {
    assert.equal(pageUrl('https://github.com/pxldi/wusel/pull/1'), 'https://github.com/pxldi/wusel/pull/1')
    assert.equal(pageUrl('http://0.0.0.0:5173/'), 'http://localhost:5173/')
  })
  test('and nothing else', () => {
    for (const h of [undefined, null, '', '#', '/abs/path.ts', 'file:///x', 'javascript:void(0)', 'mailto:a@b.c'])
      assert.equal(pageUrl(h), null, String(h))
  })
})

describe('shownUrl and pageLabel', () => {
  test('the bar drops the slash of a bare host and keeps the rest', () => {
    assert.equal(shownUrl('http://localhost:5173/'), 'http://localhost:5173')
    assert.equal(shownUrl('https://example.com/a/'), 'https://example.com/a/')
    assert.equal(shownUrl('https://example.com/?q=1'), 'https://example.com/?q=1')
    assert.equal(shownUrl('about:blank'), '')
    assert.equal(shownUrl(''), '')
  })
  test('a tab shows the title, else the host', () => {
    assert.equal(pageLabel('http://localhost:5173/', 'Vite App'), 'Vite App')
    assert.equal(pageLabel('http://localhost:5173/', '  '), 'localhost:5173')
    assert.equal(pageLabel('', null), 'New page')
  })
})

describe('localUrls', () => {
  test('finds the addresses a dev server prints, without colour codes or trailing punctuation', () => {
    const out = [
      '  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m',
      '  ➜  Network: http://192.168.1.20:5173/',
      'Server listening on http://127.0.0.1:8000.',
      'API at http://0.0.0.0:3001/api, docs at https://example.com/docs'
    ].join('\n')
    assert.deepEqual(localUrls(out), ['http://localhost:5173/', 'http://127.0.0.1:8000/', 'http://localhost:3001/api'])
  })
  test('keeps each address once, at its newest place', () => {
    const out = 'http://localhost:5173/ then http://localhost:3000/ then http://localhost:5173/'
    assert.deepEqual(localUrls(out), ['http://localhost:3000/', 'http://localhost:5173/'])
  })
  test('stops at quotes and brackets', () => {
    assert.deepEqual(localUrls('open("http://localhost:4000/x") [http://localhost:4001]'), ['http://localhost:4000/x', 'http://localhost:4001/'])
  })
})

describe('splitLocal', () => {
  test('cuts printed output around dev server addresses', () => {
    assert.deepEqual(splitLocal('  Local:   http://localhost:5173/\n  Network: http://192.168.1.2:5173/'), [
      '  Local:   ',
      { url: 'http://localhost:5173/', text: 'http://localhost:5173/' },
      '\n  Network: http://192.168.1.2:5173/'
    ])
    assert.deepEqual(splitLocal('at http://0.0.0.0:8000.'), ['at ', { url: 'http://localhost:8000/', text: 'http://0.0.0.0:8000' }, '.'])
    assert.deepEqual(splitLocal('no address'), ['no address'])
    assert.deepEqual(splitLocal(''), [])
  })
})

describe('geometry', () => {
  test('overlaps needs shared area', () => {
    const a = { x: 0, y: 0, width: 100, height: 100 }
    assert.equal(overlaps(a, { x: 50, y: 50, width: 100, height: 100 }), true)
    assert.equal(overlaps(a, { x: 100, y: 0, width: 50, height: 50 }), false)
    assert.equal(overlaps(a, { x: 0, y: 100, width: 50, height: 50 }), false)
    assert.equal(overlaps(a, { x: -10, y: -10, width: 5, height: 5 }), false)
  })
  test('viewBounds scales by the app zoom and keeps edges together', () => {
    assert.deepEqual(viewBounds({ x: 100, y: 36, width: 480, height: 600 }, 1.2), { x: 120, y: 43, width: 576, height: 720 })
    assert.deepEqual(viewBounds({ x: 10.4, y: 0, width: 0.2, height: 5 }, 1), { x: 10, y: 0, width: 1, height: 5 })
    assert.deepEqual(viewBounds({ x: 0, y: 0, width: 0, height: 0 }, 1.5), { x: 0, y: 0, width: 0, height: 0 })
  })
})
