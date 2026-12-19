// Claude Code over the Agent SDK, the daemon against a fake CLI that speaks the SDK's protocol: a permission
// prompt and its answers (also from a phone), a stopped turn, and a message sent around a daemon restart.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../shared/accounts.mts'
import type { Session } from '../shared/protocol.ts'
import { act, fakeCli } from './fake-cli.mts'
import { rmTmp } from './rm-tmp.mts'

process.env.FAKE_DIR = join(tmp, 'fake')
mkdirSync(process.env.FAKE_DIR, { recursive: true })
const { Sessions } = await import('../daemon/sessions.mts')
const fake = fakeCli(tmp, {
  input: '$FAKE_DIR/$LARP_SESSION.in',
  control: '$FAKE_DIR/$LARP_SESSION.control',
  events: '$FAKE_DIR/$LARP_SESSION.events'
})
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
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (ok()) return
  throw new Error(`timed out: ${what}`)
}
const file = (s: Session, ext: string): string => join(process.env.FAKE_DIR!, `${s.id}.${ext}`)
const read = (s: Session, ext: string): string => (existsSync(file(s, ext)) ? readFileSync(file(s, ext), 'utf8') : '')
const control = (s: Session): Record<string, any>[] => read(s, 'control').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const prompted = (s: Session, text: string, id: string): void => act(file(s, 'events'), { hook: 'UserPromptSubmit', payload: { prompt: text, prompt_id: id } })
const asks = (s: Session, id: string, command: string): void =>
  act(file(s, 'events'), { request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: id, input: { command } } })
const result = (s: Session, subtype = 'success'): void =>
  act(file(s, 'events'), { message: { type: 'result', subtype, is_error: subtype !== 'success', result: '', errors: [], modelUsage: {}, session_id: s.id } })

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
      git: { branch: async () => null, pr: async () => null }
    },
    () => {}
  )
  running.push(a)
  await a.load()
  return a
}

test('a permission: allowed from the app, denied with words from a phone', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Clean up' })
  await until('briefed', () => read(s, 'in') === 'Clean up\n')
  prompted(s, 'Clean up', 'p1')
  await until('working', () => s.status === 'working')
  asks(s, 'toolu_1', 'rm -rf build')
  await until('asks', () => s.status === 'attention' && !!s.claudePrompt)
  assert.equal(s.ask?.kind, 'permission')
  assert.equal(a.answerClaudePrompt(s, 'stale', { kind: 'pick', index: 0 }), false)
  assert.equal(a.answerClaudePrompt(s, s.claudePrompt!.id, { kind: 'pick', index: 0 }), true)
  await until('back to work', () => s.status === 'working' && !s.ask)
  const answers = (): Record<string, any>[] => control(s).filter((r) => r.type === 'control_response').map((r) => r.response.response)
  await until('allowed', () => answers().some((r) => r.behavior === 'allow'))

  asks(s, 'toolu_2', 'rm -rf dist')
  await until('asks again', () => !!s.claudePrompt)
  const no = s.ask!.choices!.find((c) => c.other) ?? s.ask!.choices!.at(-1)!
  assert.equal(await a.respondPrompt(s, { choice: no.i, text: 'Keep dist' }), true)
  await until('denied', () => answers().some((r) => r.behavior === 'deny' && r.message === 'Keep dist'))
  assert.equal(await a.respondPrompt(s, { choice: 0 }), false, 'no prompt is up any more')
})

test('a stopped turn ends: the session is mine again and takes the next message', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Build it' })
  await until('briefed', () => read(s, 'in') === 'Build it\n')
  prompted(s, 'Build it', 'p1')
  await until('working', () => s.status === 'working')
  assert.equal(a.interrupt(s), true)
  await until('interrupt sent', () => control(s).some((r) => r.subtype === 'interrupt'))
  // Claude Code fires no Stop hook for a stopped turn; its result message is all there is.
  result(s, 'error_during_execution')
  await until('mine', () => s.status === 'waiting')
  assert.ok(!s.wake)
  await a.sendMessage(s, 'weiter', [], true)
  await until('sent', () => read(s, 'in').endsWith('weiter\n'))
})

test('a turn that ends right after it began leaves the session waiting', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Quick' })
  await until('briefed', () => read(s, 'in') === 'Quick\n')
  prompted(s, 'Quick', 'p1')
  // Claude Code goes on once the hook has answered.
  await until('hook answered', () => control(s).some((r) => r.type === 'control_response'))
  result(s)
  await sleep(400)
  assert.equal(s.status, 'waiting')
})

test('a message Claude Code had not taken when the daemon stopped goes in after the restart, once', async () => {
  const a = await daemon()
  const s = await a.start({ dir: repo, prompt: 'Long work' })
  await until('briefed', () => read(s, 'in') === 'Long work\n')
  prompted(s, 'Long work', 'p1')
  await until('working', () => s.status === 'working')
  await a.sendMessage(s, 'weiter', [], true)
  a.stopAll()
  await sleep(300)

  const b = await daemon()
  const again = b.find(s.id)!
  assert.ok(again.running)
  await until('sent again', () => read(s, 'in').split('weiter').length - 1 === 2)
  prompted(again, 'weiter', 'p2')
  await until('taken', () => again.status === 'working')
  b.stopAll()
  await sleep(300)
  const c = await daemon()
  assert.ok(c.find(s.id)!.running)
  await sleep(500)
  assert.equal(read(s, 'in').split('weiter').length - 1, 2, 'a message it took is not sent again')
})
