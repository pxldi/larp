// The manager and topic groups (daemon/manager-groups.mts): when it hears of a crowded project or a new session
// that may fit a group, the `group` proposal it makes, Apply (as things stand then) with an undo, and the Auto
// level, where a grouping is applied at once, logged, and taken back by its Undo.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { DaemonEvent, Session, UndoStep } from '../shared/protocol.ts'
import { MANAGER_DEFAULTS, type ManagerAction, type ManagerConfig } from '../shared/manager.mts'
import { AUTO_DEFAULTS } from '../shared/manager-auto.mts'
import type { Project } from '../shared/projects.mts'

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { Manager } = await import('../daemon/manager.mts')
const { Projects, groupHooks } = await import('../daemon/projects.mts')
const { GroupWatch } = await import('../daemon/manager-groups.mts')
const fake = join(tmp, 'claude')
writeFileSync(
  fake,
  `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_DIR/$LARP_SESSION.argv"\nstty raw -echo 2>/dev/null\nexec 3<&0\ncat <&3 >> "$FAKE_DIR/$LARP_SESSION.in" &\nwhile :; do sleep 0.1; done\n`
)
chmodSync(fake, 0o755)
const game = join(tmp, 'acme-game')
const docs = join(tmp, 'acme-docs')
for (const d of [game, docs]) mkdirSync(d, { recursive: true })

const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const read = (f: string): string => (existsSync(f) ? readFileSync(f, 'utf8') : '')
const argv = (id: string): string[] => read(join(process.env.FAKE_DIR!, `${id}.argv`)).split('\n')
const status = (id: string, st: string) => writeFileSync(join(STATE, `${id}.status`), st)

const told: ManagerAction[] = []
const changes: { by: string; text: string; undo: UndoStep[] }[] = []
let cfg: ManagerConfig = { ...MANAGER_DEFAULTS, on: true, level: 'suggest', auto: { ...AUTO_DEFAULTS, perHour: 100 } }
const a = new Sessions(
  {
    claude: fake,
    remoteControl: false,
    args: [],
    autoCompactWindow: null,
    model: 'opus',
    effort: 'medium',
    accounts: async () => [account],
    git: { branch: async () => 'main', pr: async () => null },
    noteDelays: [30],
    settleMs: 0,
    managerRole: (s) => m.role(s),
    onItems: (s, items) => m.items(s, items)
  },
  (e: DaemonEvent) => m.observe(e)
)
const projects = new Projects(join(tmp, 'config', 'projects.json'), () => {})
await projects.load()
const mdir = join(tmp, 'manager')
const m = new Manager(a, {
  config: async () => cfg,
  save: async (patch) => void (cfg = { ...cfg, ...patch }),
  gatherMs: 300,
  everyMs: 600,
  stuckEveryMs: 100,
  dir: mdir,
  told: (x) => void told.push(x),
  groups: groupHooks(projects, (by, text, undo) => void changes.push({ by: by.id, text, undo }))
})
after(() => {
  m.stop()
  a.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})
await a.load()
await m.load()

let mgr: Session
let acme: Project
const ss: Record<string, Session> = {}
const NAMES = ['Bow draw weight', 'Arrow trails', 'Quiver UI', 'Harbour docks', 'Harbour crane', 'Build pipeline', 'Release build']
/** Plays an undo as the app does. */
async function undo(steps: UndoStep[]): Promise<void> {
  for (const st of steps) {
    const [, , pid] = st.path.split('/')
    assert.equal(st.method, 'PUT')
    await projects.setGroups(pid, (st.body as { groups: unknown }).groups)
  }
}

test('setup: the manager, a project with seven sessions in no group', async () => {
  await m.apply(cfg)
  mgr = m.session()!
  await until('manager runs', () => argv(mgr.id).length > 1)
  acme = await projects.add({ name: 'ACME Game', folders: [game] })
  await projects.add({ name: 'ACME Docs', folders: [docs] })
  for (const n of NAMES) ss[n] = await a.start({ dir: game, name: n })
  await until('all run', () => NAMES.every((n) => argv(ss[n].id).length > 1))
})

test('watch: more than five in no group asks once; a dismissed lot stays quiet until three more come', async () => {
  const list: Pick<Session, 'id' | 'name' | 'dir'>[] = []
  const p: Project[] = [{ id: 'pg', name: 'ACME Game', color: 'blue', folders: [game], order: 0 }]
  const w = new GroupWatch({
    file: join(tmp, 'watch.json'),
    hooks: { list: () => p, apply: async () => new Map(), set: async () => {}, told: () => {} },
    sessions: () => list as Session[],
    now: () => 1
  })
  const add = (n: number) => {
    for (let i = 0; i < n; i++) list.push({ id: `s${list.length}`, name: `Task ${list.length}`, dir: game })
  }
  add(5)
  assert.deepEqual(w.check(list[0] as Session), [], 'five is fine')
  add(1)
  const first = w.check(list[5] as Session)
  assert.equal(first.length, 1)
  assert.equal(first[0].subject, 'project')
  assert.match(first[0].text, /has 6 sessions in no topic group: "Task 0" \(s0\); .*propose action group/)
  add(2)
  assert.deepEqual(w.check(list[7] as Session), [], 'two new ones: not yet')
  add(1)
  assert.match(w.check(list[8] as Session)[0]?.text ?? '', /has 9 sessions/)
  // Kept on disk: a restart does not ask about the same lot again.
  await sleep(50)
  const again = new GroupWatch({ file: join(tmp, 'watch.json'), hooks: { list: () => p, apply: async () => new Map(), set: async () => {}, told: () => {} }, sessions: () => list as Session[], now: () => 1 })
  await again.load()
  assert.deepEqual(again.check(list[0] as Session), [])
  // A project with groups: a session that finished a turn in none gets one line, once.
  p[0].groups = [{ id: 'gbow', name: 'Bow weapons', sessions: list.slice(0, 8).map((s) => s.id) }]
  list.push({ id: 'snew', name: 'Longbow sounds', dir: game })
  const fit = again.check(list.at(-1) as Session)
  assert.equal(fit.length, 1)
  assert.match(fit[0].text, /new session in no topic group: "Longbow sounds" \(snew\).*Its groups: "Bow weapons"/)
  assert.deepEqual(again.check(list.at(-1) as Session), [])
})

test('the manager hears of the crowded project once a session finishes a turn', async () => {
  const s = ss['Quiver UI']
  status(s.id, 'working')
  await until('working', () => s.status === 'working')
  status(s.id, 'waiting')
  await until('waiting', () => s.status === 'waiting')
  // Its batch goes out when the manager can take a turn; the batch itself is what counts here.
  status(mgr.id, 'waiting')
  await until('typed into the manager', () => /Project "ACME Game" has 7 sessions in no topic group/.test(read(join(process.env.FAKE_DIR!, `${mgr.id}.in`))), 8000)
})

test('a group proposal is a card: it is checked, Apply sorts what is still there, its undo puts the groups back', async () => {
  const id = (n: string) => ss[n].id
  await assert.rejects(m.propose(mgr, { action: 'group', title: 'Sort', project: 'ACME Game', groups: [{ name: 'Bows', sessions: [id('Bow draw weight')] }] }), /why missing/)
  await assert.rejects(m.propose(mgr, { action: 'group', title: 'Sort', project: 'ACME Docs', why: 'x', groups: [{ name: 'Bows', sessions: [id('Bow draw weight')] }] }), /not in ACME Docs/)
  await assert.rejects(
    m.propose(mgr, { action: 'group', title: 'Sort', project: 'ACME Game', why: 'x', groups: [{ name: 'A', sessions: [id('Quiver UI')] }, { name: 'B', sessions: [id('Quiver UI')] }] }),
    /in two groups/
  )
  const p = await m.propose(mgr, {
    action: 'group',
    title: 'Sort ACME Game by topic',
    project: 'ACME Game',
    why: 'Bows, the harbour and the builds are three separate pieces of work',
    groups: [
      { name: 'Bow weapons', sessions: [id('Bow draw weight'), id('Arrow trails'), id('Quiver UI')] },
      { name: 'Harbour', sessions: [id('Harbour docks'), id('Harbour crane')] },
      { name: 'Builds', sessions: [id('Build pipeline'), id('Release build')] }
    ]
  })
  assert.equal(p.applied, undefined)
  assert.equal(mgr.proposals!.length, 1)
  assert.equal(projects.find(acme.id)!.groups, undefined, 'nothing happens before the click')
  // Archived after the card came: Apply leaves it out.
  a.rename(ss['Release build'], undefined, undefined, true)
  await m.run(mgr, p.id)
  assert.equal(mgr.proposals!.length, 0)
  const gs = projects.find(acme.id)!.groups!
  assert.deepEqual(
    gs.map((g) => [g.name, g.sessions.length]),
    [
      ['Bow weapons', 3],
      ['Harbour', 2],
      ['Builds', 1]
    ]
  )
  const c = changes.at(-1)!
  assert.equal(c.by, mgr.id)
  assert.equal(c.text, 'sorted 6 sessions in ACME Game into Bow weapons, Harbour, Builds')
  await undo(c.undo)
  assert.equal(projects.find(acme.id)!.groups, undefined)
  // Again for the Auto test, by hand this time.
  await projects.applyPlan(acme.id, [{ name: 'Bow weapons', sessions: [id('Bow draw weight')] }])
})

test('Auto: a group proposal is applied at once, logged, and its Undo puts the groups back', async () => {
  cfg = { ...cfg, level: 'auto', auto: { ...cfg.auto, cleanup: true } }
  await m.apply(cfg)
  const before = structuredClone(projects.find(acme.id)!.groups)
  const r = await m.propose(mgr, { action: 'group', title: 'Add to Bow weapons', project: 'ACME Game', why: 'about arrows', groups: [{ name: 'bow weapons', sessions: [ss['Arrow trails'].id] }] })
  assert.equal(r.applied, 'sorted 1 session in ACME Game into Bow weapons')
  assert.equal(mgr.proposals!.length, 0, 'no card')
  assert.deepEqual(projects.find(acme.id)!.groups![0].sessions, [ss['Bow draw weight'].id, ss['Arrow trails'].id])
  const e = told.at(-1)!
  assert.equal(e.rule, 'autoGroup')
  assert.equal(e.undo, 'groups')
  assert.equal(e.why, 'about arrows')
  await m.undo(e.id)
  assert.deepEqual(projects.find(acme.id)!.groups, before)
  await assert.rejects(m.undo(e.id), /taken back already/)
  // The cleanup switch off: back to a card.
  cfg = { ...cfg, auto: { ...cfg.auto, cleanup: false } }
  await m.apply(cfg)
  const card = await m.propose(mgr, { action: 'group', title: 'Add to Bow weapons', project: 'ACME Game', why: 'about arrows', groups: [{ name: 'Bow weapons', sessions: [ss['Arrow trails'].id] }] })
  assert.equal(card.applied, undefined)
  assert.equal(mgr.proposals!.length, 1)
})
