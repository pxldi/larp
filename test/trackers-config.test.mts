// trackers.json, and the one-time move from jiradash's config.toml (in a throwaway home).
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fromJiradash, parseTrackersFile, withoutTracker } from '../shared/trackers-config.mts'
import { boardDataDir, migrateJiradash, type Paths, readSecrets, trackersPath } from '../src/main/board/migrate.mts'

const root = mkdtempSync(join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), 'larp-cfg-'))
after(() => rmSync(root, { recursive: true, force: true }))

function home(name: string): Paths {
  const h = join(root, name)
  return { home: h, config: join(h, '.config'), data: join(h, '.local/share') }
}
function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

const TOML = `[jira]
site = "https://acme.atlassian.net/"
email = "me@example.com"
board = 7
jql = "project = ACME AND sprint in openSprints() ORDER BY Rank ASC"
backlog_jql = ""

[claude]
projects_dir = "~/code"
`

test("jiradash's config keeps its meaning", () => {
  const { file, tokenFile } = fromJiradash({
    jira: { site: 'https://acme.atlassian.net/', email: 'me@example.com', board: 7, jql: 'project = ACME', backlog_jql: '' },
    claude: { projects_dir: '~/code' }
  })
  const j = file.trackers[0]
  assert.equal(tokenFile, '~/.config/jiradash/token')
  assert.equal(file.projectsDir, '~/code')
  assert.deepEqual(j, {
    id: 'jira',
    kind: 'jira',
    name: 'Jira',
    site: 'https://acme.atlassian.net',
    email: 'me@example.com',
    board: 7,
    jql: 'project = ACME',
    backlogJql: null,
    prefixes: ['ACME']
  })
  assert.deepEqual(file.extensions, {})
  // No board or query in the toml: none is made up, and trackers.json then says what is missing.
  const d = fromJiradash({ jira: { site: 's', email: 'e' } })
  const dj = d.file.trackers as Record<string, unknown>[]
  assert.equal(dj[0].board, undefined)
  assert.equal(dj[0].jql, undefined)
  assert.equal(d.file.projectsDir, '~/work/projects')
  assert.throws(() => parseTrackersFile(d.file), /jira: set board and jql/)
  assert.throws(() => fromJiradash({ jira: { site: 's' } }), /site and email/)
})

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
  assert.deepEqual(ok.extensions, {})
  assert.deepEqual(parseTrackersFile({ trackers: [] }).trackers, [])
  // Extension sections pass through unchecked; each extension reads its own.
  assert.deepEqual(parseTrackersFile({ trackers: [], extensions: { chat: { url: '~/f' } } }).extensions, { chat: { url: '~/f' } })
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

test('migration with a keyring: token encrypted into secrets.json, cache and state carried over', async () => {
  const p = home('keyring')
  write(join(p.config, 'jiradash/config.toml'), TOML)
  write(join(p.config, 'jiradash/token'), 'tok-123\n')
  write(join(p.data, 'jiradash/cache.json'), '{"site":"x","issues":[],"subtasks":[]}')
  write(join(p.data, 'jiradash/state.json'), '{"claudeDirs":{"PROJ-1":"/r"},"theme":"dark"}')
  const m = await migrateJiradash(p, (s) => `enc(${s})`)
  assert.deepEqual(m, { token: 'secrets' })
  const file = parseTrackersFile(JSON.parse(readFileSync(trackersPath(p), 'utf8')))
  const j = file.trackers[0] as { site: string; tokenFile?: string; backlogJql: string | null }
  assert.equal(j.site, 'https://acme.atlassian.net')
  assert.equal(j.tokenFile, undefined)
  assert.equal(j.backlogJql, null)
  assert.deepEqual(file.extensions, {})
  assert.equal(file.projectsDir, '~/code')
  assert.deepEqual(await readSecrets(p), { jira: { token: 'enc(tok-123)' } })
  // Windows has no file modes; files under %APPDATA% are the user's by ACL.
  if (process.platform !== 'win32') assert.equal(statSync(join(p.config, 'larp/secrets.json')).mode & 0o777, 0o600)
  assert.ok(existsSync(join(boardDataDir(p), 'jira.json')))
  assert.deepEqual(JSON.parse(readFileSync(join(boardDataDir(p), 'state.json'), 'utf8')), { claudeDirs: { 'PROJ-1': '/r' } })
  // The old files stay.
  assert.ok(existsSync(join(p.config, 'jiradash/config.toml')))
  assert.ok(existsSync(join(p.config, 'jiradash/token')))
  // Once only: a second start changes nothing.
  writeFileSync(join(p.config, 'jiradash/config.toml'), TOML.replace('board = 7', 'board = 8'))
  assert.equal(await migrateJiradash(p, (s) => s), null)
  assert.equal((parseTrackersFile(JSON.parse(readFileSync(trackersPath(p), 'utf8'))).trackers[0] as { board: number }).board, 7)
})

test('migration without a keyring: trackers.json points at the token file, nothing in secrets.json', async () => {
  const p = home('nokeyring')
  write(join(p.config, 'jiradash/config.toml'), `[jira]\nsite = "https://a.atlassian.net"\nemail = "e"\ntoken_file = "~/secret/jira"\n`)
  write(join(p.home, 'secret/jira'), 'tok')
  assert.deepEqual(await migrateJiradash(p, null), { token: 'file' })
  const j = JSON.parse(readFileSync(trackersPath(p), 'utf8')).trackers[0]
  assert.equal(j.tokenFile, '~/secret/jira')
  assert.equal(existsSync(join(p.config, 'larp/secrets.json')), false)
})

test('no old config: nothing happens', async () => {
  const p = home('fresh')
  assert.equal(await migrateJiradash(p, (s) => s), null)
  assert.equal(existsSync(trackersPath(p)), false)
})

test('withoutTracker drops one tracker and keeps the rest of the file', () => {
  const raw = {
    projectsDir: '~/code',
    extensions: { chat: { on: true } },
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
  assert.deepEqual(next.extensions, { chat: { on: true } })
  assert.equal(raw.trackers.length, 2)
  parseTrackersFile(next)
  assert.throws(() => withoutTracker(raw, 'nope'), /No tracker "nope"/)
})
