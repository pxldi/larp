// What an agy session shows while it works (agy 1.5.29): the spinner line as the working line's words, a prompt
// that leaves the session once it is answered although the spinner never stops redrawing, and the folders it may
// read without asking. Screens recorded from a real agy run, with demo paths.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { readAgyScreen } from '../shared/agy-screen.mts'
import { helperCard } from '../shared/helper-card.mts'
import { inboxOf } from '../shared/manager.mts'
import { agyReadable, agyStatus, briefPaths } from '../daemon/agy-cli.mts'
import { agyTranscriptPath } from '../daemon/agy-transcript.mts'

const LINUX_ONLY = { skip: process.platform === 'win32' && 'agy is Linux-only for now' }

const FIX = join(import.meta.dirname, 'fixtures/agy')
const screen = (name: string): string[] => readFileSync(join(FIX, `screen-${name}.txt`), 'utf8').split('\n')

// Every await above runs before the first test: with --test-force-exit a file whose tests all finished exits before
// a later top-level await returns, and the tests after it never run.
// ---- The daemon with a fake agy that draws a recorded file access prompt, and after any key the recorded working
// screen with its spinner turning, as the real one does, until the turn ends.
process.env.FAKE_LOG = join(tmp, 'log')
process.env.FAKE_SCREENS = FIX
mkdirSync(process.env.FAKE_LOG, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const fake = join(tmp, 'agy')
writeFileSync(
  fake,
  `#!/bin/bash
printf '%s\\n' "$@" > "$FAKE_LOG/$LARP_SESSION.args"
stty -echo 2>/dev/null
[ -e "$FAKE_LOG/quiet" ] && exec sleep 60
draw() { printf '\\033[2J\\033[H%s' "$(sed "s/⡿/$2/" "$FAKE_SCREENS/screen-$1.txt")"; }
draw file-access ⡿
printf '\\033]9;Antigravity CLI needs tool confirmation\\007'
IFS= read -rsn1 _
for i in $(seq 1 15); do for f in ⣷ ⣯ ⣟ ⡿ ⢿ ⣻ ⣽ ⣾; do draw file-access-answered $f; sleep 0.05; done; done
printf '\\033]9;Antigravity CLI is ready for input\\007'
exec sleep 60
`
)
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' })
git('init', '-q')
git('-c', 'user.email=demo@example.com', '-c', 'user.name=demo', 'commit', '-q', '--allow-empty', '-m', 'init')
const wt = join(tmp, 'repo-wt')
git('worktree', 'add', '-q', wt, '-b', 'demo')
const notes = join(tmp, 'notes')
mkdirSync(notes)

const d = new Sessions(
  {
    claude: '/bin/false',
    agy: fake,
    agyData: join(tmp, 'agy-data'),
    mcp: null,
    remoteControl: false,
    args: [],
    autoCompactWindow: null,
    model: 'opus',
    effort: 'medium',
    accounts: async () => [],
    git: { branch: async () => null, pr: async () => null },
    noteDelays: [30],
    settleMs: 0
  },
  () => {}
)
await d.load()
after(() => d.stopAll())
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const argsOf = (id: string): string[] => {
  const f = join(process.env.FAKE_LOG!, `${id}.args`)
  return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n') : []
}

test('agy screen: the spinner line above the input box is what agy does now', () => {
  assert.equal(readAgyScreen(screen('reading')).working, 'Reading file…', 'the tip under it is skipped')
  assert.equal(readAgyScreen(screen('running-elapsed')).working, 'Running command…', 'agy’s own seconds are left out')
  const thinking = readAgyScreen(screen('thinking')).working
  assert.match(thinking ?? '', /^Thinking… \(Initial inspection points toward/, 'a thought: Thinking, the thought behind it')
  assert.equal(readAgyScreen(screen('thinking')).mode, 'auto')
  // 1.5.26 had no spinner line, only "esc to cancel".
  assert.equal(readAgyScreen(screen('working')).working, 'Working')
  assert.equal(readAgyScreen(screen('idle-auto')).working, null)
})

test('agy screen: the file access prompt, and the screen after it was answered', () => {
  const p = readAgyScreen(screen('file-access'))
  assert.equal(p.working, null)
  assert.equal(p.prompt?.title, 'File access')
  assert.equal(p.prompt?.question, 'Allow access to this file?')
  assert.deepEqual(p.prompt?.choices.map((c) => c.label), ['Yes, allow access', 'No, deny access'])
  const after = readAgyScreen(screen('file-access-answered'))
  assert.equal(after.prompt, null)
  assert.equal(after.working, 'Reading file…')
})

test('agy screen: a command prompt whose long choices run on in the first column', () => {
  const p = readAgyScreen(screen('permission-wrapped')).prompt
  assert.equal(p?.title, 'Command')
  assert.equal(p?.question, 'Run this command?')
  assert.deepEqual(p?.choices.map((c) => c.n), ['1', '2', '3', '4'])
  assert.equal(p?.choices[1].label, "Yes, and always allow in this conversation for commands that start with 'rm -rf /home/demo1/projects/fog-tree-wt/scratch.txt'")
  assert.match(p?.choices[2].label ?? '', /\(Persist to settings\.json\)$/)
  assert.equal(p?.choices[3].label, 'No, cancel')
})

test('agy status: idle before the status line says working is no turn end, also once the conversation exists', () => {
  const sig = { state: 'idle', pending: false, osc: null, prompt: false, children: 0, started: true }
  assert.equal(agyStatus(sig, 'new'), null)
  assert.equal(agyStatus({ ...sig, osc: 'ready' }, 'new'), 'waiting', 'agy says it is done')
  assert.equal(agyStatus(sig, 'working'), 'waiting')
})

test('agy reads: its folder, the main checkout, role folders and existing paths of the brief; never / or home', LINUX_ONLY, () => {
  assert.deepEqual(briefPaths('Read /srv/repo/docs/plan.md, then ~/notes/ and `/opt/x`.', '/home/demo'), [
    '/srv/repo/docs/plan.md',
    '/home/demo/notes',
    '/opt/x'
  ])
  const ok = new Set(['/srv/repo/docs/plan.md', '/home/demo/notes', '/home/demo', '/home', '/'])
  assert.deepEqual(
    agyReadable(
      { dir: '/home/demo/repo-wt', main: '/home/demo/repo', addDirs: ['/home/demo/crew'], brief: ['/srv/repo/docs/plan.md', '/home/demo/notes', '/missing', '/home/demo', '/home', '/'] },
      '/home/demo',
      (p) => ok.has(String(p))
    ),
    ['/home/demo/repo-wt', '/home/demo/repo', '/home/demo/crew', '/srv/repo/docs/plan.md', '/home/demo/notes']
  )
  assert.deepEqual(agyReadable({ dir: '/home/demo/repo', main: '/home/demo/repo', addDirs: [], brief: [] }, '/home/demo'), ['/home/demo/repo'])
})

test('daemon: an answered agy prompt leaves the helper card, the Inbox and the status while the spinner turns', LINUX_ONLY, async () => {
  const lead = await d.start({ dir: repo, agent: 'agy', prompt: 'lead' })
  const h = await d.start({ dir: wt, agent: 'agy', parent: lead.id, prompt: `Fix the fog. The notes are in ${notes}/ and the plan in /missing/plan.md.` })
  // The status line says working all along, as agy's does while a sensitive-file prompt is up.
  writeFileSync(join(STATE, `${h.id}.line.json`), JSON.stringify({ agent_state: 'working', conversation_id: 'conv-live' }))
  await until('the prompt is on the session', () => h.status === 'attention' && h.ask?.title === 'File access')
  assert.equal(helperCard(h).label, 'needs you')
  assert.deepEqual(inboxOf([h]).map((i) => i.title), ['File access'])
  d.input(h, '\r')
  // The fake redraws its spinner every 50 ms for six seconds: the prompt must go long before that.
  await until('the answered prompt is gone', () => h.ask == null && h.status === 'working', 2500)
  assert.equal(helperCard(h).needsYou, false)
  assert.equal(helperCard(h).label, 'working')
  assert.deepEqual(inboxOf([h]), [])
  writeFileSync(join(STATE, `${h.id}.line.json`), JSON.stringify({ agent_state: 'idle', conversation_id: 'conv-live' }))
  await until('the turn ends', () => h.status === 'waiting')

  // Its process may read its worktree, the main checkout and the folder the brief names, without asking.
  const args = argsOf(h.id)
  const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
  const allow: string[] = settings.permissions.allow
  assert.deepEqual(allow.slice(0, 2), [`read_file(${wt})`, `read_file(${repo})`])
  assert.ok(allow.includes(`read_file(${notes})`), 'the folder the brief names')
  assert.ok(allow.some((r) => /crews/.test(r)), 'the crew folder its role adds')
  assert.ok(!allow.some((r) => r.includes('/missing')), 'a path that does not exist')
})

test('daemon: each turn end of an agy helper reports to its lead, the one after a background wake too', LINUX_ONLY, async () => {
  // From here the fake agy draws nothing: no prompt, so the status line alone says what the helper does.
  writeFileSync(join(process.env.FAKE_LOG!, 'quiet'), '')
  const lead = await d.start({ dir: repo, agent: 'agy', prompt: 'lead' })
  const h = await d.start({ dir: wt, agent: 'agy', parent: lead.id, prompt: 'Build it and open the PR.' })
  // The lead sits at its prompt card here, so the notes stay queued where the test can read them.
  const note = (): string | undefined => (d as unknown as { notes: Map<string, Map<string, string>> }).notes.get(lead.id)?.get(h.id)
  const lineOf = (state: string): void => writeFileSync(join(STATE, `${h.id}.line.json`), JSON.stringify({ agent_state: state, conversation_id: 'conv-report' }))
  const path = agyTranscriptPath(join(tmp, 'agy-data'), 'conv-report')
  mkdirSync(dirname(path), { recursive: true })
  let step = 0
  const reply = (at: string, content: string): void =>
    writeFileSync(path, `${JSON.stringify({ step_index: step++, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: at, content })}\n`, { flag: 'a' })
  lineOf('working')
  await until('helper working', () => h.status === 'working')
  // agy ends a turn while its build runs as a background task, then wakes when the build is done.
  reply('2026-12-08T10:00:00Z', 'Building the tests, I will continue once the build finishes.')
  lineOf('idle')
  await until('the interim report', () => !!note()?.includes('once the build finishes'))
  lineOf('working')
  await until('working again', () => h.status === 'working' && !note())
  reply('2026-12-08T10:20:00Z', 'Built the package, PR opened. Open: none.')
  lineOf('idle')
  await until('the final report', () => !!note()?.includes('PR opened'))
  // Read, but still queued: the lead sits at its prompt card. "reported" waits until the lead has the note.
  assert.equal(helperCard(h).label, 'report not delivered yet')
})
