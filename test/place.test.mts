// Where a new session goes (src/renderer/src/lib/place.mts): projects by recent activity, the default place, a
// ticket's project, and the folders offered outside the projects.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Project } from '../shared/projects.mts'
import { membership } from '../shared/projects.mts'
import { groupMembership } from '../shared/groups.mts'
import { firstPlace, mainFolder, NOWHERE, otherFolders, parsePlace, placeOfTicket, rankProjects, seenFolders, settle } from '../src/renderer/src/lib/place.mts'

const project = (id: string, folders: string[], order: number, groups: Project['groups'] = []): Project => ({ id, name: id, color: 'blue', folders, order, groups })
const api = project('api', ['/p/acme-api'], 0, [{ id: 'g1', name: 'Login', sessions: ['s2'] }])
const web = project('web', ['/p/acme-web', '/p/acme-web-docs'], 1)
const ops = project('ops', [], 2)
const projects = [api, web, ops]

const at = (min: number): string => new Date(Date.UTC(2026, 11, 11, 9, min)).toISOString()
const session = (id: string, dir: string, min: number, more: Record<string, unknown> = {}) => ({ id, dir, createdAt: at(0), activeAt: at(min), ...more })
const sessions = [
  session('s1', '/p/acme-api', 5, { key: 'ACME-1' }),
  session('s2', '/p/acme-api', 7, { key: 'ACME-2' }),
  session('s3', '/p/acme-web', 30, { key: 'WEB-9' }),
  session('m', '/h/.local/state/larp/manager', 59, { manager: true }),
  session('h1', '/p/acme-web', 50, { parent: 's3', key: 'ACME-1' })
]
const of = membership(sessions, projects)
const groups = groupMembership(sessions, projects, of)

test('projects come by their latest session activity, the rest in sidebar order', () => {
  assert.deepEqual(rankProjects(projects, sessions, of).map((p) => p.id), ['web', 'api', 'ops'])
  assert.deepEqual(rankProjects(projects, [], new Map()).map((p) => p.id), ['api', 'web', 'ops'])
})

test('a place settles on what still exists', () => {
  // A project's main folder is its first; a gone one is skipped; none at all runs in the "No folder" folder.
  assert.deepEqual(settle({ project: 'web' }, projects), { project: 'web', group: null, dir: '/p/acme-web' })
  assert.deepEqual(settle({ project: 'web' }, projects, new Set(['/p/acme-web'])), { project: 'web', group: null, dir: '/p/acme-web-docs' })
  assert.equal(mainFolder(ops), null)
  assert.deepEqual(settle({ project: 'ops', dir: '/elsewhere' }, projects), { project: 'ops', group: null, dir: null })
  // Its second folder stays picked; a group that is gone drops out, one that exists stays.
  assert.deepEqual(settle({ project: 'web', dir: '/p/acme-web-docs', group: 'g1' }, projects), { project: 'web', group: null, dir: '/p/acme-web-docs' })
  assert.deepEqual(settle({ project: 'api', group: 'g1' }, projects), { project: 'api', group: 'g1', dir: '/p/acme-api' })
  // A project that is gone counts as nothing.
  assert.equal(settle({ project: 'old', dir: '/p/acme-api' }, projects), null)
  // A folder alone: in the project that holds it, else on its own; a gone one counts as nothing.
  assert.deepEqual(settle({ dir: '/p/acme-api/sub' }, projects), { project: 'api', group: null, dir: '/p/acme-api/sub' })
  assert.deepEqual(settle({ dir: '/p/notes' }, projects), { project: null, group: null, dir: '/p/notes' })
  assert.equal(settle({ dir: '/p/notes' }, projects, new Set(['/p/notes'])), null)
  assert.deepEqual(settle({}, projects), NOWHERE)
})

test('the default is the first candidate that holds: context, the session split from, the last start', () => {
  assert.deepEqual(firstPlace([null, { project: 'old' }, { project: 'api', group: 'g1' }], projects), { project: 'api', group: 'g1', dir: '/p/acme-api' })
  assert.deepEqual(firstPlace([undefined, null], projects), NOWHERE)
  // "No folder" remembered is a place too.
  assert.deepEqual(firstPlace([{ project: null, group: null, dir: null }, { project: 'api' }], projects), NOWHERE)
})

test("a ticket goes where its sessions are, else where its folder or its board's tickets are", () => {
  const o = { sessions, of, groups, projects }
  // Its own latest session: project and group (a helper with the key does not count).
  assert.deepEqual(placeOfTicket('ACME-2', o), { project: 'api', group: 'g1', dir: '/p/acme-api' })
  assert.deepEqual(placeOfTicket('ACME-1', o), { project: 'api', group: null, dir: '/p/acme-api' })
  // A new ticket: the folder it was last started in, then the latest session of its board's prefix.
  assert.deepEqual(placeOfTicket('ACME-77', { ...o, suggested: '/p/acme-web-docs' }), { project: 'web', group: null, dir: '/p/acme-web-docs' })
  assert.deepEqual(placeOfTicket('ACME-77', o), { project: 'api', group: null, dir: null })
  assert.deepEqual(placeOfTicket('WEB-1', o), { project: 'web', group: null, dir: null })
  assert.equal(placeOfTicket('NEW-1', o), null)
})

test('"Other folder …" leaves out project folders and the "No folder" one, a few at most', () => {
  const found = ['/p/acme-api', '/p/notes', '/h/projects', '/p/acme-web/sub', '/p/a', '/p/b', '/p/c', '/p/d'].map((dir) => ({ dir }))
  assert.deepEqual(otherFolders(found, projects, '/h/projects'), ['/p/notes', '/p/a', '/p/b', '/p/c'])
  assert.deepEqual(otherFolders(found, projects, null, 2), ['/p/notes', '/h/projects'])
})

test("the folders seen are the leads' (a ticket worktree's repo), not the manager's", () => {
  const list = [...sessions, session('t', '/p/acme-api-acme3-wt', 9, { worktree: { path: '/p/acme-api-acme3-wt', repo: '/p/acme-api', branch: 'b' } })]
  assert.deepEqual(
    seenFolders(list).map((f) => f.dir),
    ['/p/acme-api', '/p/acme-api', '/p/acme-web', '/p/acme-api']
  )
})

test('a remembered place reads back, and junk reads as nothing', () => {
  assert.deepEqual(parsePlace(JSON.stringify({ project: 'api', group: 'g1', dir: '/p/acme-api' })), { project: 'api', group: 'g1', dir: '/p/acme-api' })
  assert.deepEqual(parsePlace(JSON.stringify({ project: 3, dir: '' })), { project: null, group: null, dir: null })
  assert.equal(parsePlace('[1]'), null)
  assert.equal(parsePlace('{'), null)
  assert.equal(parsePlace(null), null)
})
