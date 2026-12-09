// The move from schnipsel's names to QUEST's: an old profile's trackers.json, secrets, token file, board cache,
// event cursor and logins in main, the board entries and tabs in localStorage, and the daemon's connection file.
import './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { parseTrackersFile } from '../shared/trackers-config.mts'
import { renamedId } from '../shared/quest-rename.mts'
import { boardDataDir, migrateSchnipsel, type Paths, readSecrets, trackersPath } from '../src/main/board/migrate.mts'
import { QUEST_MARK, renameBoards } from '../src/renderer/src/lib/quest-rename.mts'
import { QuestMcp } from '../daemon/quest-mcp.mts'

const root = mkdtempSync(join(tmpdir(), 'wusel-quest-'))
after(() => rmSync(root, { recursive: true, force: true }))

function home(name: string): Paths {
  const h = join(root, name)
  return { home: h, config: join(h, '.config'), data: join(h, '.local/share') }
}
function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** A stand-in for localStorage. */
function fakeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size
    }
  }
}

test('the old setup ids get the new name, other ids stay', () => {
  assert.equal(renamedId('schnipsel'), 'quest')
  assert.equal(renamedId('schnipsel-2'), 'quest-2')
  assert.equal(renamedId('home'), 'home')
  assert.equal(renamedId('schnipsel-side'), 'schnipsel-side')
  assert.equal(renamedId('jira'), 'jira')
})

test('an old profile with schnipsel boards loads as QUEST with the same boards, secrets and state', async () => {
  const p = home('old')
  const wusel = join(p.config, 'wusel')
  const old = {
    trackers: [
      { id: 'jira', kind: 'jira', name: 'Jira', site: 'https://acme.example', email: 'a@acme.example', board: 1, jql: 'project = PROJ', prefixes: ['PROJ'] },
      { id: 'schnipsel', kind: 'schnipsel', name: 'Garden', url: 'https://kanban.example', board: 3, prefixes: ['SN'], auth: 'oauth' },
      { id: 'schnipsel-2', kind: 'schnipsel', name: 'schnipsel', url: 'https://kanban.example', board: 4, prefixes: ['SIDE'], tokenFile: join(wusel, 'schnipsel-2.token') },
      { id: 'home', kind: 'schnipsel', name: 'Home', url: 'https://cards.example', board: null, prefixes: ['HOME'] }
    ],
    projectsDir: '~/work',
    extensions: { funk: { on: true } }
  }
  write(trackersPath(p), JSON.stringify(old))
  write(join(wusel, 'secrets.json'), JSON.stringify({ jira: { token: 'J' }, home: { token: 'H' }, 'oauth:https://kanban.example': { grant: 'G' } }))
  write(join(wusel, 'schnipsel-2.token'), 'sn_side\n')
  write(join(wusel, 'schnipsel-oauth/kanban.example.json'), '{"url":"https://kanban.example"}')
  const data = boardDataDir(p)
  write(join(data, 'schnipsel.json'), '{"issues":[{"key":"SN-1"}]}')
  write(join(data, 'schnipsel.cursor'), '812')
  write(join(data, 'schnipsel-2.cursor'), '90')
  write(join(data, 'jira.json'), '{"issues":[]}')

  assert.deepEqual(await migrateSchnipsel(p), { schnipsel: 'quest', 'schnipsel-2': 'quest-2' })

  const file = parseTrackersFile(JSON.parse(readFileSync(trackersPath(p), 'utf8')))
  assert.deepEqual(
    file.trackers.map((t) => [t.id, t.kind, t.name, t.board]),
    [
      ['jira', 'jira', 'Jira', 1],
      ['quest', 'quest', 'Garden', 3],
      ['quest-2', 'quest', 'QUEST', 4],
      ['home', 'quest', 'Home', null]
    ]
  )
  const [, garden, side, own] = file.trackers as Record<string, unknown>[]
  assert.equal(garden.url, 'https://kanban.example')
  assert.equal(garden.auth, 'oauth')
  assert.deepEqual(garden.prefixes, ['SN'])
  assert.equal(side.tokenFile, join(wusel, 'quest-2.token'))
  assert.equal(readFileSync(join(wusel, 'quest-2.token'), 'utf8'), 'sn_side\n')
  assert.equal(own.url, 'https://cards.example')
  assert.equal(file.projectsDir, '~/work')
  assert.deepEqual(file.extensions, { funk: { on: true } })
  // Secrets keep their ciphertext; the login stays under its URL.
  assert.deepEqual(await readSecrets(p), { jira: { token: 'J' }, home: { token: 'H' }, 'oauth:https://kanban.example': { grant: 'G' } })
  assert.ok(existsSync(join(wusel, 'quest-oauth/kanban.example.json')))
  assert.ok(!existsSync(join(wusel, 'schnipsel-oauth')))
  assert.equal(readFileSync(join(data, 'quest.json'), 'utf8'), '{"issues":[{"key":"SN-1"}]}')
  assert.equal(readFileSync(join(data, 'quest.cursor'), 'utf8'), '812')
  assert.equal(readFileSync(join(data, 'quest-2.cursor'), 'utf8'), '90')
  assert.ok(existsSync(join(data, 'jira.json')))

  // Once is enough.
  assert.equal(await migrateSchnipsel(p), null)
})

test('a board token in secrets.json moves to the new id', async () => {
  const p = home('secret')
  write(trackersPath(p), JSON.stringify({ trackers: [{ id: 'schnipsel', kind: 'schnipsel', url: 'https://kanban.example', prefixes: ['SN'] }] }))
  write(join(p.config, 'wusel/secrets.json'), JSON.stringify({ schnipsel: { token: 'CIPHER' } }))
  await migrateSchnipsel(p)
  assert.deepEqual(await readSecrets(p), { quest: { token: 'CIPHER' } })
  assert.equal(parseTrackersFile(JSON.parse(readFileSync(trackersPath(p), 'utf8'))).trackers[0].id, 'quest')
})

test('the renderer keeps unread marks, card order and the board tab of a renamed board', () => {
  const layout = {
    t: 'split',
    kids: [
      { t: 'pane', id: 'p1', session: '@board', tabs: ['@board', 's1'] },
      { t: 'pane', id: 'p2', session: '@board:schnipsel-2', tabs: ['@board:schnipsel-2', '@board:jira'] }
    ]
  }
  const unread = { 'SIDE-4': [{ key: 'SIDE-4', kind: 'comment', who: 'Sam', at: '2026-12-01T10:00:00Z', text: 'x' }] }
  const s = fakeStore({
    'unread:schnipsel': '{"SN-1":[]}',
    'unread:schnipsel-2': JSON.stringify(unread),
    'order:schnipsel-2': '{"col:0":["SIDE-4"]}',
    'done:schnipsel-2': 'fade',
    'unread:jira': '{}',
    'side:@board:schnipsel-2': '{"open":true}',
    layout: JSON.stringify(layout)
  })
  renameBoards(s)
  assert.deepEqual(JSON.parse(s.getItem('unread:quest-2')!), unread)
  assert.equal(s.getItem('unread:quest'), '{"SN-1":[]}')
  assert.equal(s.getItem('order:quest-2'), '{"col:0":["SIDE-4"]}')
  assert.equal(s.getItem('done:quest-2'), 'fade')
  assert.equal(s.getItem('side:@board:quest-2'), '{"open":true}')
  assert.equal(s.getItem('unread:jira'), '{}')
  for (const k of s.m.keys()) assert.ok(!k.includes('schnipsel'), k)
  const kids = JSON.parse(s.getItem('layout')!).kids
  assert.deepEqual(kids[0].tabs, ['@board', 's1'])
  assert.equal(kids[1].session, '@board:quest-2')
  assert.deepEqual(kids[1].tabs, ['@board:quest-2', '@board:jira'])
  assert.equal(s.getItem(QUEST_MARK), 'done')

  // After the move, an id someone later names `schnipsel` by hand keeps its entries.
  s.setItem('unread:schnipsel', '{}')
  renameBoards(s)
  assert.equal(s.getItem('unread:schnipsel'), '{}')
})

test("the daemon's sessions connection moves from schnipsel-mcp.json", async () => {
  const dir = join(root, 'daemon')
  const old = join(dir, 'schnipsel-mcp.json')
  const file = join(dir, 'quest-mcp.json')
  write(old, JSON.stringify({ url: 'https://kanban.example', token: 'sn_x' }))
  assert.deepEqual(await new QuestMcp({ file, old }).status(), { url: 'https://kanban.example', via: 'token' })
  assert.ok(existsSync(file))
  assert.ok(!existsSync(old))
})
