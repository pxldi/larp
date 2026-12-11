// Topic groups inside projects (shared/groups.mts): how projects.json keeps them, which group a session shows in,
// how long a done session stays, and what a move or a proposal does to the lists.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPlan, doneUntil, findGroup, foldedGroup, groupMembership, lingers, moveSessions, nextExpiry, ungroupedLeads } from '../shared/groups.mts'
import { membership, parseGroups, parseProjects, type Project } from '../shared/projects.mts'

const WEB = '/home/dev/acme-web'
const API = '/home/dev/acme-api'

test('storage: projects.json from before groups loads as it was; groups round-trip; broken entries are dropped', () => {
  const old = [{ id: 'p0000000001', name: 'ACME Web', color: 'blue', folders: [WEB], order: 0 }]
  assert.deepEqual(parseProjects(old), old, 'no groups field appears')
  const withGroups = [{ ...old[0], groups: [{ id: 'g0000000001', name: 'Harbour', sessions: ['a', 'b'], collapsed: false }] }]
  assert.deepEqual(parseProjects(JSON.parse(JSON.stringify(withGroups))), withGroups)
  assert.deepEqual(
    parseGroups([
      { id: 'g1', name: '  Bow   weapons ', sessions: ['a', 'a', 7, 'b'] },
      { id: 'g1', name: 'Same id', sessions: [] },
      { id: 'g2', name: '', sessions: ['c'] },
      { name: 'No id', sessions: [] },
      { id: 'g3', name: 'Builds', sessions: ['b', 'c'], collapsed: 'yes' },
      null
    ]),
    [
      { id: 'g1', name: 'Bow weapons', sessions: ['a', 'b'] },
      { id: 'g3', name: 'Builds', sessions: ['c'] }
    ],
    'a session is in one group at most, the first one'
  )
  assert.deepEqual(parseProjects([{ ...old[0], groups: [] }]), old, 'an empty list is kept as none')
})

const projects: Project[] = [
  { id: 'pweb', name: 'ACME Web', color: 'blue', folders: [WEB], order: 0, groups: [{ id: 'gbow', name: 'Bow weapons', sessions: ['s1', 's9'] }, { id: 'gharbour', name: 'Harbour', sessions: ['s2'] }] },
  { id: 'papi', name: 'ACME API', color: 'teal', folders: [API], order: 1, groups: [{ id: 'gbuild', name: 'Builds', sessions: ['s3'] }] }
]
const sessions = [
  { id: 's1', dir: WEB },
  { id: 'h1', dir: '/tmp/elsewhere', parent: 's1' },
  { id: 's2', dir: WEB },
  // In Builds' list, but its folder puts it in ACME Web: it shows in no group until it is in ACME API again.
  { id: 's3', dir: WEB },
  { id: 's4', dir: WEB },
  { id: 's5', dir: API, archived: true },
  { id: 'm', dir: '/state/manager', manager: true }
]

test('membership: a lead shows in its group only while it is in that project; helpers go with their lead', () => {
  const of = membership(sessions, projects)
  const g = groupMembership(sessions, projects, of)
  assert.equal(g.get('s1'), 'gbow')
  assert.equal(g.get('h1'), 'gbow', 'the helper follows its lead, wherever its own folder is')
  assert.equal(g.get('s2'), 'gharbour')
  assert.equal(g.has('s3'), false, 'moved to another project: not in its old group')
  assert.equal(g.has('s4'), false)
  assert.deepEqual(
    ungroupedLeads(sessions, 'pweb', of, g).map((s) => s.id),
    ['s3', 's4']
  )
  assert.equal(groupMembership(sessions, [{ ...projects[0], groups: undefined }], of).size, 0)
})

test('moves: a session is in one group at most, across projects; out of a group; an unknown group throws', () => {
  const into = moveSessions(projects, ['s3', 's2'], 'pweb', 'gbow')
  assert.deepEqual(into.get('pweb'), [
    { id: 'gbow', name: 'Bow weapons', sessions: ['s1', 's9', 's3', 's2'] },
    { id: 'gharbour', name: 'Harbour', sessions: [] }
  ])
  assert.deepEqual(into.get('papi'), [{ id: 'gbuild', name: 'Builds', sessions: [] }], 's3 left Builds')
  const out = moveSessions(projects, ['s1'], 'pweb', null)
  assert.deepEqual([...out.keys()], ['pweb'])
  assert.deepEqual(out.get('pweb')![0].sessions, ['s9'])
  assert.equal(moveSessions(projects, ['s4'], 'pweb', null).size, 0, 'nothing to change')
  assert.throws(() => moveSessions(projects, ['s4'], 'pweb', 'gnope'), /no such group/)
})

test('a proposal: an existing name fills that group, a new name makes one, sessions leave their old group', () => {
  let n = 0
  const out = applyPlan(
    projects[0].groups!,
    [
      { name: 'harbour', sessions: ['s4', 's1'] },
      { name: 'Builds', sessions: ['s3'] },
      { name: '  ', sessions: ['s7'] },
      { name: 'Empty', sessions: [] }
    ],
    () => `gnew${++n}`
  )
  assert.deepEqual(out, [
    { id: 'gbow', name: 'Bow weapons', sessions: ['s9'] },
    { id: 'gharbour', name: 'Harbour', sessions: ['s2', 's4', 's1'] },
    { id: 'gnew1', name: 'Builds', sessions: ['s3'] }
  ])
  assert.equal(projects[0].groups![0].sessions.length, 2, 'the input stays as it was')
  assert.equal(findGroup(out, 'HARBOUR').id, 'gharbour')
  assert.equal(findGroup(out, 'gnew1').name, 'Builds')
  assert.throws(() => findGroup(out, 'Docs'), /no group named Docs \(groups: Bow weapons, Harbour, Builds\)/)
  assert.throws(() => findGroup([...out, { id: 'gx', name: 'builds', sessions: [] }], 'Builds'), /more than one group is named Builds/)
})

test('done: archived with a time stays until the end of the next day by default; old archives never come back', () => {
  // Local time: 2026-12-10 15:30.
  const at = new Date(2026, 11, 10, 15, 30).getTime()
  const s = { archived: true, archivedAt: new Date(at).toISOString() }
  assert.equal(doneUntil(at, 'nextday'), new Date(2026, 11, 12).getTime())
  assert.equal(doneUntil(at, 'day'), new Date(2026, 11, 11).getTime())
  assert.equal(doneUntil(at, 'week'), new Date(2026, 11, 17).getTime())
  assert.equal(doneUntil(at, 'off'), at)
  assert.equal(lingers(s, 'nextday', new Date(2026, 11, 11, 23, 59).getTime()), true)
  assert.equal(lingers(s, 'nextday', new Date(2026, 11, 12, 0, 0).getTime()), false)
  assert.equal(lingers(s, 'off', at + 1), false)
  assert.equal(lingers({ archived: true }, 'week', at), false, 'archived before LARP kept the time')
  assert.equal(lingers({ archived: false, archivedAt: s.archivedAt }, 'week', at), false)
  const later = { archived: true, archivedAt: new Date(at + 3_600_000).toISOString() }
  assert.equal(nextExpiry([later, s, { archived: true }], 'day', at + 10), new Date(2026, 11, 11).getTime())
  assert.equal(nextExpiry([s], 'day', new Date(2026, 11, 11).getTime()), null, 'nothing left to wait for')
})

test('fold: the user decides; without a choice a group folds once everything in it is done', () => {
  assert.equal(foldedGroup({}, 0, 3), true)
  assert.equal(foldedGroup({}, 1, 3), false)
  assert.equal(foldedGroup({}, 0, 0), false, 'an empty group stays open as a drop target')
  assert.equal(foldedGroup({ collapsed: false }, 0, 3), false)
  assert.equal(foldedGroup({ collapsed: true }, 2, 0), true)
})
