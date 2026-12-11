// A dialog of Claude Code's own in a lead (the auto mode setup of 2.1.345) when a helper reports: the note waits and
// goes in once the dialog closes, exactly once; a note the lead never shows is typed again; LARP's own messages wait
// in the outbox. The daemon runs a fake claude that draws the screen the test gives it and logs what is typed.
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
import { rmTmp } from './rm-tmp.mts'

// The dialogs are read off the screen through ConPTY, which is not ported yet.
const CONPTY = { skip: process.platform === 'win32' && 'ConPTY screen reading and keys are not ported yet' }

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions, STATE } = await import('../daemon/sessions.mts')
const script = join(tmp, 'fake.mjs')
writeFileSync(
  script,
  `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
const base = process.env.FAKE_DIR + '/' + process.env.LARP_SESSION
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(base + '.in', d))
let last = null
setInterval(() => {
  const t = existsSync(base + '.screen') ? readFileSync(base + '.screen', 'utf8') : ''
  if (t === last) return
  last = t
  process.stdout.write('\\x1b[2J\\x1b[H' + t.split('\\n').join('\\r\\n'))
}, 30)
`
)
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
const draw = (id: string, rows: string[]) => writeFileSync(file(id, 'screen'), rows.join('\n'))
/** The lead's prompt hook: what Claude Code hands UserPromptSubmit when a prompt goes in. */
const hook = (id: string, prompt: string, n: number) =>
  writeFileSync(join(STATE, `${id}.prompt.json`), JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt_id: `p${n}`, prompt }))

const fx = (name: string): string[] => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8')) as string[]
const RULE = '─'.repeat(110)
const IDLE = ['', '● Done.', '', RULE, '❯ ', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)']
// The recorded dialog, without the rows above it (the fake's terminal is 34 rows).
const SETUP = fx('cc345-automode-setup').slice(-24)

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
      claude: process.execPath,
      remoteControl: false,
      args: [script],
      autoCompactWindow: null,
      model: 'opus',
      effort: 'medium',
      accounts: async () => [account],
      git: { branch: async () => null, pr: async () => null },
      noteDelays: [30, 150, 400],
      settleMs: 0,
      confirmMs: 700
    },
    () => {}
  )
  running.push(a)
  await a.load()
  return a
}

test('a helper reports while a dialog is up in its lead: the note waits, then goes in once', CONPTY, async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const helper = await a.start({ dir: repo, parent: lead.id, prompt: 'Fix the login form' })
  draw(lead.id, IDLE)
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')
  status(helper.id, 'working')
  await until('helper working', () => helper.status === 'working')

  // The dialog comes up after the turn ended. The note is read before the daemon's screen check (250 ms after the
  // last draw) has seen it: only the screen read at the time of typing stops it.
  draw(lead.id, SETUP)
  await sleep(90)
  assert.equal(lead.ask ?? null, null, 'the screen check has not run yet')
  answer(helper, 'PR #11 opened, not merged. 5 of 5 checks pass.')
  status(helper.id, 'waiting')
  await until('note held', () => a.pendingNotes(lead.id).length === 1)
  await until('dialog seen', () => lead.ask?.kind === 'dialog')
  assert.equal(lead.ask?.title, 'Teach auto mode about your environment?')
  assert.equal(groupOf(lead), 'attention', 'the lead needs the user')
  assert.equal(helper.noteDue, helper.reported, 'its report has not reached the lead')
  assert.equal(helperCard(helper).label, 'report not delivered yet')

  // A message of LARP's own (the manager's) waits for the dialog too.
  a.say(lead, '[larp manager] Anything stuck?', { unlessAsking: true })
  assert.deepEqual(a.outboxOf(lead.id), ['[larp manager] Anything stuck?'])
  await sleep(300)
  assert.equal(typed(lead.id), '', 'not one byte went into the dialog')

  // The user closes the dialog: the note and the message go in, each once.
  draw(lead.id, IDLE)
  await until('note typed in', () => notesIn(lead.id) === 1)
  await until('message typed in', () => typed(lead.id).includes('Anything stuck?'))
  assert.deepEqual(a.pendingNotes(lead.id), [])
  assert.deepEqual(a.outboxOf(lead.id), [])
  assert.match(typed(lead.id), new RegExp(`\\(${helper.id}\\) finished its turn`))

  // Its prompt hook shows the note: delivered, nothing typed again.
  hook(lead.id, typed(lead.id).split('\x1b[200~')[1].split('\x1b[201~')[0], 1)
  status(lead.id, 'working')
  await until('confirmed', () => !helper.noteDue)
  assert.equal(helperCard(helper).label, 'reported')
  await sleep(1000)
  assert.equal(notesIn(lead.id), 1, 'exactly once')
  assert.equal(typed(lead.id).split('Anything stuck?').length - 1, 1)
})

test('a note the lead never shows (swallowed by a dialog) is typed again, at most twice', CONPTY, async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const helper = await a.start({ dir: repo, parent: lead.id, prompt: 'Upgrade the parser' })
  draw(lead.id, IDLE)
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')
  status(helper.id, 'working')
  await until('helper working', () => helper.status === 'working')
  answer(helper, 'Parser upgraded.')
  status(helper.id, 'waiting')
  await until('note typed in', () => notesIn(lead.id) === 1)
  // No prompt hook, no turn: the lead did not take it. Its input is empty, so it goes in again.
  await until('typed again', () => notesIn(lead.id) === 2, 4000)
  await until('and once more', () => notesIn(lead.id) === 3, 4000)
  await sleep(1800)
  assert.equal(notesIn(lead.id), 3, 'then LARP stops')
  assert.ok(helper.noteDue, 'and the helper card says so')
  // The lead reads its helper itself (LARP MCP): no longer due.
  a.seen(lead.id, [helper.id])
  assert.equal(helper.noteDue, null)
})

test('a note waits while the lead input holds text, and is not typed on top of it', CONPTY, async () => {
  const a = await daemon()
  const lead = await a.start({ dir: repo })
  const helper = await a.start({ dir: repo, parent: lead.id, prompt: 'Write the docs' })
  draw(lead.id, IDLE)
  status(lead.id, 'waiting')
  await until('lead waiting', () => lead.status === 'waiting')
  status(helper.id, 'working')
  await until('helper working', () => helper.status === 'working')
  answer(helper, 'Docs written.')
  status(helper.id, 'waiting')
  await until('note typed in', () => notesIn(lead.id) === 1)
  // The note sits in the input without its Enter: typing it again would double it.
  draw(lead.id, ['', RULE, '❯ [Pasted text #1 +3 lines]', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)'])
  await sleep(2500)
  assert.equal(notesIn(lead.id), 1)
})
