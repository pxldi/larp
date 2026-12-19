// trackers.json validation and helpers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTrackersFile, withoutTracker } from '../shared/trackers-config.mts'

test('trackers.json is checked', () => {
  const ok = parseTrackersFile({
    trackers: [
      { id: 'jira', kind: 'jira', site: 'https://a.atlassian.net', email: 'e', board: 3, jql: 'project = PROJ' },
      { id: 'home', kind: 'quest', url: 'https://quest.example', prefixes: ['dd', 'WSL'] }
    ]
  })
  assert.equal(ok.trackers.length, 2)
  assert.deepEqual(ok.trackers[0].prefixes, ['PROJ'])
  assert.equal(ok.trackers[0].name, 'Jira')
  // The backlog query follows the project of the sprint query.
  assert.ok((ok.trackers[0] as { backlogJql: string }).backlogJql.startsWith('project = PROJ AND assignee = currentUser()'))
  assert.deepEqual(ok.trackers[1].prefixes, ['DD', 'WSL'])
  assert.equal(ok.trackers[1].name, 'QUEST')
  assert.equal(ok.trackers[1].url, 'https://quest.example')
  assert.equal(ok.projectsDir, '~/work/projects')
  assert.deepEqual(parseTrackersFile({ trackers: [] }).trackers, [])
  assert.throws(() => parseTrackersFile({ trackers: [{ id: 'j', kind: 'jira', site: 's', email: 'e', board: 1 }] }), /j: set jql/)
  assert.throws(() => parseTrackersFile({ trackers: [{ id: 'j', kind: 'jira', site: 's', email: 'e', jql: 'x' }] }), /j: set board /)

  assert.throws(() => parseTrackersFile({}), /must be a list/)
  assert.throws(() => parseTrackersFile({ trackers: [{ kind: 'jira' }] }), /id is missing/)
  assert.throws(() => parseTrackersFile({ trackers: [{ id: 'Bad Id', kind: 'jira' }] }), /lower-case/)
  assert.throws(
    () => parseTrackersFile({ trackers: [{ id: 'a', kind: 'x' }, { id: 'a', kind: 'y' }] }),
    /Two trackers have the id "a"/
  )
  assert.throws(
    () => parseTrackersFile({ trackers: [{ id: 'a', kind: 'x', prefixes: ['DD'] }, { id: 'b', kind: 'y', prefixes: ['DD'] }] }),
    /DD belongs to both a and b/
  )
  assert.throws(() => parseTrackersFile({ trackers: [{ id: 'a', kind: 'x', prefixes: ['D-D'] }] }), /not a key prefix/)
  assert.throws(() => parseTrackersFile({ trackers: [{ id: 'j', kind: 'jira', site: 's', board: 1, jql: 'x' }] }), /email is missing/)
})

test('withoutTracker drops one tracker and keeps the rest of the file', () => {
  const raw = {
    projectsDir: '~/code',
    trackers: [
      { id: 'jira', kind: 'jira', name: 'Work', site: 'https://x.atlassian.net', email: 'a@b.c', board: 1, jql: 'x', tokenFile: '/t' },
      { id: 'quest', kind: 'quest', name: 'Home', url: 'https://k.example', board: 2, auth: 'oauth' }
    ]
  }
  const { next, removed } = withoutTracker(raw, 'quest')
  assert.equal(removed.url, 'https://k.example')
  assert.deepEqual(
    (next.trackers as { id: string }[]).map((t) => t.id),
    ['jira']
  )
  assert.equal(next.projectsDir, '~/code')
  assert.equal(raw.trackers.length, 2)
  parseTrackersFile(next)
  assert.throws(() => withoutTracker(raw, 'nope'), /No tracker "nope"/)
})
