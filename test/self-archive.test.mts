// A session that archives itself (archive_self): the pending mark as pure functions, then the daemon with a fake
// claude: archived once the turn ends, called off by the user's next message, dropped by a daemon restart, and
// a helper that archives itself while its lead may not archive it this way.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import { crewState } from '../shared/orchestrator.mts'
import { archiveDue, type PendingArchive, sends, stepArchive } from '../shared/self-archive.mts'

// The daemon is set up before the first test: under --test-force-exit a file that awaits after one can be cut off.
process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const { transcriptPath } = await import('../daemon/transcript.mts')
const { agentsDir } = await import('../daemon/agents.mts')
assert.ok(STATE.startsWith(tmp), `state dir ${STATE} is outside the test folder`)
const fake = join(tmp, 'claude')
writeFileSync(fake, `#!/bin/sh\nstty raw -echo 2>/dev/null\nexec cat >> "$FAKE_DIR/$WUSEL_SESSION.in"\n`)
chmodSync(fake, 0o755)
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const GRACE = 150
const opts = (): ConstructorParameters<typeof Sessions>[0] => ({
  claude: fake,
  remoteControl: false,
  args: [],
  autoCompactWindow: 250_000,
  model: 'opus',
  effort: 'medium',
  accounts: async () => [account],
  git: { branch: async () => null, pr: async () => null },
  noteDelays: [30, 150, 400],
  settleMs: 0,
  selfArchiveMs: GRACE
})
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  rmSync(tmp, { recursive: true, force: true })
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const status = (id: string, st: string) => writeFileSync(join(STATE, `${id}.status`), st)
async function daemon(grace = GRACE): Promise<InstanceType<typeof Sessions>> {
  const a = new Sessions({ ...opts(), selfArchiveMs: grace }, () => {})
  running.push(a)
  await a.load()
  return a
}
/** A turn that runs, calls archive_self, and ends. */
async function turn(a: InstanceType<typeof Sessions>, id: string, call = true): Promise<void> {
  const s = a.find(id)!
  status(id, 'working')
  await until('working', () => s.status === 'working')
  if (call) a.archiveSelf(s)
}

test('mark: a turn end makes it due, work without the user waits for the next end, the user or a restart calls it off', () => {
  const asked: PendingArchive = { at: 't0', turnEnded: null }
  const ended = stepArchive(asked, { k: 'status', status: 'waiting', at: 't1' })
  assert.deepEqual(ended, { at: 't0', turnEnded: 't1' })
  assert.equal(archiveDue(ended, 'waiting', 't1'), true)
  assert.equal(archiveDue(asked, 'waiting', 't1'), false, 'no turn ended yet')

  // A note typed into a lead starts a turn: the mark waits for that turn's end, and the old timer finds nothing.
  const again = stepArchive(ended, { k: 'status', status: 'working', at: 't2' })
  assert.deepEqual(again, { at: 't0', turnEnded: null })
  assert.equal(archiveDue(again, 'working', 't1'), false)
  const later = stepArchive(again, { k: 'status', status: 'waiting', at: 't3' })
  assert.equal(archiveDue(later, 'waiting', 't1'), false, 'the timer of the earlier end')
  assert.equal(archiveDue(later, 'waiting', 't3'), true)
  assert.equal(stepArchive(asked, { k: 'status', status: 'attention', at: 't4' })?.turnEnded, null, 'a permission prompt is no turn end')

  assert.equal(stepArchive(asked, { k: 'user' }), null)
  assert.equal(stepArchive(ended, { k: 'user' }), null, 'a message in the grace after the turn')
  assert.equal(stepArchive(ended, { k: 'gone' }), null)
  assert.equal(stepArchive(null, { k: 'status', status: 'waiting', at: 't5' }), null, 'nothing pending, nothing starts')
  assert.equal(archiveDue(null, 'waiting', 't1'), false)

  assert.equal(sends('fix the test\r'), true)
  assert.equal(sends('\r'), true)
  assert.equal(sends('\x1b'), true, 'Esc interrupts')
  assert.equal(sends('\x03'), true)
  assert.equal(sends('fix the'), false, 'typing without sending')
  assert.equal(sends('\x1b[I'), false, 'a focus report')
  assert.equal(sends('\x1b[200~two\nlines\x1b[201~'), false, 'a paste before its Enter')
})

test('daemon: archive_self waits for the end of the turn, then archives and stops the session', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'tidy up' })
  await turn(a, s.id)
  assert.ok(s.archiveAfterTurn, 'marked')
  assert.equal(s.archived, undefined, 'not mid-turn: the reply is still being written')
  await sleep(GRACE * 2)
  assert.ok(!s.archived && s.running, 'still at work')
  status(s.id, 'waiting')
  await until('archived', () => !!s.archived)
  assert.ok(s.archivedBySelf)
  assert.equal(s.archiveAfterTurn, null)
  await until('stopped', () => !s.running)
  assert.equal(s.exit, null, 'stopped by wusel, no failure')

  // Undo in the app: unarchived the usual way, and the line about it goes.
  a.rename(s, undefined, undefined, false)
  assert.equal(s.archived, false)
  assert.equal(s.archivedBySelf, null)
  assert.throws(() => a.archiveSelf(s), /not running/)
})

test('daemon: a turn that ends with a background agent at work is not archived until the turn of its report ends', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'check the build' })
  await turn(a, s.id)
  // The agent Claude left running: its meta (not finished) and a transcript written just now.
  const d = agentsDir(repo, s.id, account.configDir)
  mkdirSync(d, { recursive: true })
  const meta = { agentType: 'general-purpose', description: 'Check the build', toolUseId: 'toolu_1', requestShape: 'background' }
  writeFileSync(join(d, 'agent-a1.meta.json'), JSON.stringify(meta))
  writeFileSync(join(d, 'agent-a1.jsonl'), '{}\n')
  status(s.id, 'waiting')
  await sleep(GRACE * 6)
  assert.ok(!s.archived && s.running, 'the agent still works')
  // It reports back: a turn of its own, and that turn's end archives.
  writeFileSync(join(d, 'agent-a1.meta.json'), JSON.stringify({ ...meta, finished: true }))
  status(s.id, 'working')
  await until('working', () => s.status === 'working')
  status(s.id, 'waiting')
  await until('archived', () => !!s.archived)
})

test('daemon: a message from the user before the turn ends calls the archive off', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'one' })
  await turn(a, s.id)
  a.input(s, 'wait, one more thing')
  assert.ok(s.archiveAfterTurn, 'typing alone sends nothing')
  a.input(s, '\r')
  assert.equal(s.archiveAfterTurn, null)
  status(s.id, 'waiting')
  await until('waiting', () => s.status === 'waiting')
  await sleep(GRACE * 3)
  assert.ok(!s.archived && s.running)

  // Within the grace after the turn ended, too.
  await turn(a, s.id)
  status(s.id, 'waiting')
  await until('waiting', () => s.status === 'waiting')
  a.input(s, '\r')
  await sleep(GRACE * 3)
  assert.ok(!s.archived && s.running)

  // A message sent through the API (the app's Wrap up, a lead's message_helper) cancels it as well.
  await turn(a, s.id)
  a.cancelSelfArchive(s)
  status(s.id, 'waiting')
  await sleep(GRACE * 3)
  assert.ok(!s.archived)

  // A turn that goes on without the user (a note typed into a lead) keeps the mark until it ends.
  await turn(a, s.id)
  status(s.id, 'waiting')
  await until('waiting', () => s.status === 'waiting')
  status(s.id, 'working')
  await until('working again', () => s.status === 'working')
  await sleep(GRACE * 2)
  assert.ok(!s.archived && s.archiveAfterTurn, 'marked, not archived')
  status(s.id, 'waiting')
  await until('archived at the second end', () => !!s.archived)
})

test('daemon: the archive waits for the reply to reach the transcript, so the stop does not cut it off', async () => {
  const grace = 500
  const a = await daemon(grace)
  const s = await a.start({ dir: repo, prompt: 'three' })
  const file = transcriptPath(s.dir, s.id, s.configDir)
  mkdirSync(dirname(file), { recursive: true })
  const reply = (text: string): void =>
    appendFileSync(file, `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`)
  status(s.id, 'working')
  await until('working', () => s.status === 'working')
  reply('Yes, we are done.')
  await sleep(20)
  a.archiveSelf(s)
  status(s.id, 'waiting')
  await until('waiting', () => s.status === 'waiting')
  const ended = Date.now()
  await sleep(grace + 400)
  assert.ok(!s.archived, 'the last answer in the transcript is from before the call: its reply is still to come')
  reply('Archiving this session once this reply ends.')
  await until('archived once the reply is written', () => !!s.archived, 1000)
  assert.ok(Date.now() - ended < grace * 4, 'before the cap for a turn that ends without text')
})

test('daemon: a restart while an archive is pending drops it; the session comes back and stays', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'two' })
  await turn(a, s.id)
  a.stopAll()
  const b = await daemon()
  const again = b.find(s.id)!
  assert.equal(again.archiveAfterTurn, null, 'the mark is gone')
  assert.ok(again.running, 'resumed as before')
  status(s.id, 'working')
  await until('working', () => again.status === 'working')
  status(s.id, 'waiting')
  await until('waiting', () => again.status === 'waiting')
  await sleep(GRACE * 3)
  assert.ok(!again.archived)
})

test('daemon: a helper archives itself and its lead sees it archived; a lead with helpers at work is refused', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo, kind: 'orchestrator', prompt: 'lead' })
  const h = await a.start({ dir: repo, parent: lead.id, prompt: 'help' })
  await turn(a, lead.id, false)
  assert.throws(() => a.archiveSelf(lead), /still runs or waits under this session/)
  assert.equal(lead.archiveAfterTurn, undefined)

  await turn(a, h.id)
  status(h.id, 'waiting')
  await until('helper archived', () => !!h.archived)
  assert.equal(crewState(h), 'archived')
  assert.equal(h.archiveReason, 'it archived itself', 'its crew card says why it went unverified')
  assert.match(a.crew(lead), /archived/)
  assert.ok(!lead.archived, 'the lead stays')

  // Its helper is archived now: the lead may go too.
  a.archiveSelf(lead)
  status(lead.id, 'waiting')
  await until('lead archived', () => !!lead.archived)
})
