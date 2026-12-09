// Ticket keys and which tracker one belongs to.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isTicketKey, issueUrl, keyInHref, keyPrefix, prefixesIn, routeKey } from '../shared/keys.mts'

test('keys are PREFIX-123 for any prefix', () => {
  for (const k of ['PROJ-576', 'DD-12', 'SIDE-7', 'A1-1', 'WSL-1000']) assert.ok(isTicketKey(k), k)
  for (const k of ['proj-576', 'R-1', 'PROJ-', 'PROJ576', '1A-2', 'PROJ-12a', '', null, undefined]) assert.ok(!isTicketKey(k), String(k))
  assert.equal(keyPrefix('DD-12'), 'DD')
  assert.equal(keyPrefix('nope'), null)
})

test('a key goes to the tracker that owns its prefix, the first claim wins', () => {
  const trackers = [
    { id: 'jira', prefixes: ['PROJ', 'OPS'] },
    { id: 'schnipsel', prefixes: ['DD', 'WSL'] },
    { id: 'late', prefixes: ['DD'] }
  ]
  assert.equal(routeKey('PROJ-1', trackers), 'jira')
  assert.equal(routeKey('OPS-9', trackers), 'jira')
  assert.equal(routeKey('DD-12', trackers), 'schnipsel')
  assert.equal(routeKey('WSL-3', trackers), 'schnipsel')
  assert.equal(routeKey('XYZ-3', trackers), null)
  assert.equal(routeKey('not a key', trackers), null)
  assert.equal(routeKey('PROJ-1', []), null)
})

test('prefixes are read from cards, sub-tasks and parents', () => {
  assert.deepEqual(
    prefixesIn([
      { key: 'PROJ-1', parent: { key: 'EPIC-4' } },
      { key: 'PROJ-2', parent: null },
      { key: 'OPS-3' }
    ]),
    ['PROJ', 'EPIC', 'OPS']
  )
})

test('ticket URLs from a template, and keys back out of links', () => {
  const jira = 'https://acme.atlassian.net/browse/{key}'
  const other = 'https://schnipsel.home/cards/{key}'
  assert.equal(issueUrl(jira, 'PROJ-1'), 'https://acme.atlassian.net/browse/PROJ-1')
  assert.equal(keyInHref('https://acme.atlassian.net/browse/PROJ-1', [jira]), 'PROJ-1')
  // Relative links and other hosts with the same path, as before.
  assert.equal(keyInHref('/browse/PROJ-1?focusedCommentId=3', [jira]), 'PROJ-1')
  assert.equal(keyInHref('https://other.atlassian.net/browse/OPS-2#x', [jira]), 'OPS-2')
  assert.equal(keyInHref('https://schnipsel.home/cards/DD-12', [jira, other]), 'DD-12')
  assert.equal(keyInHref('https://acme.atlassian.net/browse/PROJ-1/extra', [jira]), null)
  assert.equal(keyInHref('https://acme.atlassian.net/wiki/spaces/X', [jira]), null)
  assert.equal(keyInHref(null, [jira]), null)
  assert.equal(keyInHref('/browse/PROJ-1', ['']), null)
})
