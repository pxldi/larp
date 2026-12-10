// A session's state outside the session is a dot: green while it works, yellow when it is my turn.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COLOR, DOT, GREEN, YELLOW, type Group } from '../src/renderer/src/lib/status.mts'
import { AGENT_NAMES, AGENT_SHORT } from '../shared/agent-kind.mts'

test('working is green, my turn and needs-me are yellow', () => {
  assert.equal(DOT.working.colour, GREEN)
  assert.equal(DOT.waiting.colour, YELLOW)
  assert.equal(DOT.attention.colour, YELLOW)
})

test('the two yellow states differ in motion, so they stay apart', () => {
  assert.equal(DOT.working.motion, 'breathe')
  assert.equal(DOT.attention.motion, 'ping')
  assert.equal(DOT.waiting.motion, 'none')
  assert.ok(DOT.stopped.hollow)
})

test('waiting on helpers or agents: a green ring that breathes, apart from working, my turn and stopped', () => {
  assert.equal(DOT.held.colour, GREEN)
  assert.equal(DOT.held.motion, 'breathe')
  // The shape tells it from working when motion is off; no dashes tell it from stopped.
  assert.ok(DOT.held.hollow && !DOT.working.hollow)
  assert.ok(!DOT.held.dashed && DOT.stopped.dashed)
  assert.notEqual(DOT.held.colour, DOT.waiting.colour)
})

test('every group has a dot in its own colour', () => {
  for (const g of Object.keys(COLOR) as Group[]) assert.equal(DOT[g].colour, COLOR[g])
})

test('no label shows the internal id agy', () => {
  for (const names of [AGENT_NAMES, AGENT_SHORT]) assert.ok(!Object.values(names).includes('agy'))
  assert.equal(AGENT_NAMES.agy, 'Antigravity')
})
