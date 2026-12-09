// Which saved tabs belong to an extension, so a layout drops them when that extension is off.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isExtTab } from '../src/renderer/src/lib/layout.ts'

test('the office and the other built-in tabs are not extension tabs', () => {
  for (const tab of ['@board', '@board:jira', '@ticket', '@office', '@cf:https://wiki.example.com/x', '@t:PROJ-123', '@side:abc'])
    assert.equal(isExtTab(tab), false, tab)
  assert.equal(isExtTab('@chat'), true)
  assert.equal(isExtTab('a1b2c3'), false)
})
