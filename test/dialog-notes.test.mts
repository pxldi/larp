// A prompt is up in a lead when a helper reports: the note waits and goes in once it is answered, exactly once.
// LARP's own messages wait in the outbox. The daemon runs a fake CLI that logs what it is sent.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { Session } from '../shared/protocol.ts'
import { helperCard } from '../shared/helper-card.mts'
import { groupOf } from '../src/renderer/src/lib/session.ts'
import { transcriptPath } from '../daemon/transcript.mts'
import { act, fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const fake = fakeCli(tmp, { input: '$FAKE_DIR/$LARP_SESSION.in', events: '$FAKE_DIR/$LARP_SESSION.events' })
const repo = join(tmp, 'repo')
mkdirSync(repo, { recursive: true })
const account: Account = { id: 'only', name: 'Only', provider: 'claude', configDir: join(tmp, 'claude-config') }
const running: InstanceType<typeof Sessions>[] = []
after(() => {
  for (const s of running) s.stopAll()
  return rmTmp(tmp)
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => boolean, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const file = (id: string, ext: string) => join(process.env.FAKE_DIR!, `${id}.${ext}`)
const typed = (id: string): string => (existsSync(file(id, 'in')) ? readFileSync(file(id, 'in'), 'utf8') : '')
const notesIn = (id: string): number => typed(id).split('finished its turn').length - 1
const status = (id: string, st: string) => writeFileSync(join(STATE, `${id}.status`), st)
/** The lead's prompt hook: what Claude Code hands UserPromptSubmit when a prompt goes in. */
const hook = (id: string, prompt: string, n: number) =>
  writeFileSync(join(STATE, `${id}.prompt.json`), JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt_id: `p${n}`, prompt }))

let clock = Date.parse('2026-01-01T10:00:00Z')
function answer(s: Session, text: string): void {
  const path = transcriptPath(s.dir, s.id, s.configDir)
  mkdirSync(dirname(path), { recursive: true })
  const at = new Date((clock += 1000)).toISOString()
  writeFileSync(path, `${JSON.stringify({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`, { flag: 'a' })
}

async function daemon(): Promise<InstanceType<typeof Sessions>> {
  const a = new Sessions(
    {
      claude: fake.command,
      useCustomClaudeExecutable: true,
      remoteControl: false,
      args: [],
      autoCompactWindow: null,
      model: 'opus',
      effort: 'medium',
      accounts: async () => [account],
      git: { branch: async () => null, pr: async () => null },
      noteDelays: [30, 150, 400],
      settleMs: 0
    },
    () => {}
  )
  running.push(a)
  await a.load()
  return a
}

test('a helper reports while a prompt is up in its lead: the note waits, then goes in once', async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const helper = await a.start({ dir: repo, parent: lead.id, prompt: 'Fix the login form' })
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')
  status(helper.id, 'working')
  await until('helper working', () => helper.status === 'working')

  // A subagent of the lead asks after the lead's turn ended.
  act(file(lead.id, 'events'), { request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 'toolu_1', input: { command: 'rm -rf build' } } })
  await until('asks', () => lead.ask?.kind === 'permission')
  answer(helper, 'PR #11 opened, not merged. 5 of 5 checks pass.')
  status(helper.id, 'waiting')
  await until('note held', () => a.pendingNotes(lead.id).length === 1)
  assert.equal(groupOf(lead), 'attention', 'the lead needs the user')
  assert.equal(helper.noteDue, helper.reported, 'its report has not reached the lead')
  assert.equal(helperCard(helper).label, 'report not delivered yet')

  // A review comment waits for the answer too.
  a.say(lead, '[larp review] Add a test.', { unlessAsking: true })
  assert.deepEqual(a.outboxOf(lead.id), ['[larp review] Add a test.'])
  await sleep(300)
  assert.equal(typed(lead.id), '', 'nothing went in')

  // Answered, and the turn is over: the note and the message go in, each once.
  assert.equal(a.answerClaudePrompt(lead, lead.claudePrompt!.id, { kind: 'pick', index: 0 }), true)
  status(lead.id, 'waiting')
  await until('note typed in', () => notesIn(lead.id) === 1)
  await until('message typed in', () => typed(lead.id).includes('Add a test.'))
  assert.deepEqual(a.pendingNotes(lead.id), [])
  assert.deepEqual(a.outboxOf(lead.id), [])
  assert.match(typed(lead.id), new RegExp(`\\(${helper.id}\\) finished its turn`))

  // Its prompt hook shows the note: delivered, nothing typed again.
  hook(lead.id, typed(lead.id), 1)
  status(lead.id, 'working')
  await until('confirmed', () => !helper.noteDue)
  assert.equal(helperCard(helper).label, 'reported')
  await sleep(1000)
  assert.equal(notesIn(lead.id), 1, 'exactly once')
  assert.equal(typed(lead.id).split('Add a test.').length - 1, 1)
})
