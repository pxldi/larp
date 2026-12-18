import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as L from '../src/renderer/src/lib/layout.ts'
import { projectLayout, restoreWorkspace, workspaceKey } from '../src/renderer/src/lib/workspace.mts'

test('each project and the global view have separate layouts, even for the same project name', () => {
  assert.equal(new Set(['', 'all', 'p1', 'p2'].map(workspaceKey)).size, 4)
  const left = L.newPane('a')
  const { root, pane } = L.split(left, left.id, 'right', 'b')
  const layout = L.setView(L.setSession(root, pane.id, 'c'), pane.id, 'terminal')
  const saved = { layout, focused: pane.id, maximized: left.id, width: 316, rail: true, archived: true, board: 'tracker2' }
  assert.deepEqual(restoreWorkspace(JSON.stringify(saved), L.newPane(), 254, false), saved)
  const clean = restoreWorkspace('{', left, 240, false)
  assert.equal(clean.layout, left)
  assert.equal(clean.width, 240)
  assert.equal(clean.focused, null)
})

test('moving a session also removes its detached panels and agent tabs from its old project', () => {
  const pane = L.newPane('a')
  const items = ['b', L.sideTab('a'), L.sideTab('b'), L.agentTab('a', 'one'), L.agentTab('b', 'two'), L.REVIEW]
  const root = items.reduce<L.Node>((l, id) => L.setSession(l, pane.id, id), pane)
  const next = projectLayout(root, { a: {} }, '', '')
  assert.deepEqual(L.panes(next)[0].tabs, ['a', L.sideTab('a'), L.agentTab('a', 'one'), L.REVIEW])
  assert.equal(projectLayout(next, { a: {} }, '', ''), next)
})

test('a project only keeps tickets for the board that opened them', () => {
  const pane = L.newPane(L.BOARD)
  const root = [L.TICKET, '@t:GAME-2', '@cf:page', '@board:other', L.REVIEW].reduce<L.Node>((l, id) => L.setSession(l, pane.id, id), pane)
  const tabs = (board: string) => L.panes(projectLayout(root, {}, board, 'a'))[0].tabs
  assert.deepEqual(tabs('a'), [L.BOARD, L.TICKET, '@t:GAME-2', '@cf:page', L.REVIEW])
  assert.deepEqual(tabs('b'), [L.BOARD, L.REVIEW])
  assert.deepEqual(tabs(''), [L.REVIEW])
})
