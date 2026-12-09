// The first prompt of a new session with pictures, the paste guard after a middle click, and tool names.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstPrompt, isMiddle, isReady, pasteTooSoon, shortTitle } from '../src/renderer/src/lib/firstprompt.mts'
import { toolName } from '../shared/tracker-name.mts'

test('without pictures the prompt starts claude as before', () => {
  assert.deepEqual(firstPrompt('fix the login', []), { prompt: 'fix the login', name: undefined, send: null })
  assert.deepEqual(firstPrompt('  ', []), { prompt: undefined, name: undefined, send: null })
})

test('with pictures a plain prompt waits and goes in with them, named as the daemon would', () => {
  assert.deepEqual(firstPrompt('make the header look like this', ['/tmp/a.png']), {
    prompt: undefined,
    name: 'make the header look like this',
    send: { text: 'make the header look like this', images: ['/tmp/a.png'] }
  })
  assert.deepEqual(firstPrompt('', ['/tmp/a.png']), { prompt: undefined, name: undefined, send: { text: '', images: ['/tmp/a.png'] } })
})

test('a ticket start keeps its command; the pictures follow it', () => {
  assert.deepEqual(firstPrompt('/ticket SN-12', ['/tmp/a.png']), {
    prompt: '/ticket SN-12',
    name: undefined,
    send: { text: '', images: ['/tmp/a.png'] }
  })
})

test('session names cut at a word near 48 characters', () => {
  assert.equal(shortTitle('short\nsecond line'), 'short')
  assert.equal(
    shortTitle('make the header of the board look like the picture I pasted here'),
    'make the header of the board look like the…'
  )
})

test('a session is ready for typing once its status line reported', () => {
  assert.equal(isReady({ running: true, live: null }), false)
  assert.equal(isReady({ running: false, live: { model: 'x' } }), false)
  assert.equal(isReady({ running: true, live: { model: 'x' } }), true)
})

test('a paste right after a text field appeared is the middle click that made it appear', () => {
  assert.equal(pasteTooSoon(1000, 1100), true)
  assert.equal(pasteTooSoon(1000, 1300), false)
  assert.equal(isMiddle({ button: 1 }), true)
  assert.equal(isMiddle({ button: 0 }), false)
})

test('"Open in" names the tool, not the board', () => {
  assert.equal(toolName({ kind: 'schnipsel', name: 'Side project' }), 'schnipsel')
  assert.equal(toolName({ kind: 'jira', name: 'Work board' }), 'Jira')
  assert.equal(toolName({ kind: 'demo', name: 'Side project' }), 'Jira')
  assert.equal(toolName({ kind: 'linear', name: 'Linear' }), 'Linear')
})
