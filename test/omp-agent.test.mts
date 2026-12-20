import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chatRows, summarize, summaryText } from '../shared/chat.mts'
import { stepOf, tasksOf } from '../shared/tasks.mts'
import type { OmpDialog, OmpDialogAnswer } from '../shared/omp.mts'
import type { Session } from '../shared/protocol.ts'
import type { AgentCli, SessionProcess } from '../daemon/agent-cli.mts'

const dir = await mkdtemp(join(tmpdir(), 'larp-omp-test-'))
process.env.XDG_STATE_HOME = join(dir, 'state')
process.env.LOCALAPPDATA = join(dir, 'state')
const { ompCli } = await import('../daemon/omp-agent.mts')
const { STATE } = await import('../daemon/state.mts')
await mkdir(STATE, { recursive: true })
const fixture = fileURLToPath(new URL('./fixtures/omp-rpc.mjs', import.meta.url))
const sessionId = 'c28b1411-ca77-4b12-9bb3-e7c63123ab6b'
const log = join(dir, 'rpc.jsonl')
const readLog = async (): Promise<Record<string, unknown>[]> => (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
const cli = ompCli({ command: process.execPath, args: [fixture] })

type Process = SessionProcess & { respondDialog(id: string, value: OmpDialogAnswer): boolean }

async function until(f: () => boolean): Promise<void> {
  const end = Date.now() + 3000
  while (!f()) {
    if (Date.now() >= end) throw new Error('Timed out waiting for OMP.')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function open(launch: Awaited<ReturnType<AgentCli['start']>>, receiveMedia = true) {
  assert.ok('open' in launch)
  const states: string[] = []
  const threads: string[] = []
  const dialogs: (OmpDialog | null)[] = []
  const media: string[][] = []
  const live: NonNullable<Session['live']>[] = []
  const notify = {
    state: (state: string) => states.push(state),
    thread: (id: string) => threads.push(id),
    dialog: (dialog: OmpDialog | null) => dialogs.push(dialog),
    ...(receiveMedia ? { media: (paths: string[]) => media.push(paths) } : {}),
    live: (info: NonNullable<Session['live']>) => live.push(info)
  }
  const proc = launch.open({ ...process.env, OMP_TEST_LOG: log } as Record<string, string>, notify) as Process
  let output = ''
  proc.onData((data) => { output += data })
  const exited = new Promise((resolve) => proc.onExit(resolve))
  return { proc, states, threads, dialogs, media, live, exited, get output() { return output } }
}

test('OMP waits for explicit tool approval and retains transcript, media and resume identity', async (t) => {
  const session = { id: 'approval', dir, prompt: 'compare' } as Session
  const run = open(await cli.start(session, { model: 'mock/test', effort: 'low' }))
  t.after(() => run.proc.kill())
  await until(() => run.dialogs.length > 0)
  assert.deepEqual(run.threads, [sessionId])
  assert.equal(run.live[0]?.model, 'mock/test')
  assert.equal(run.live[0]?.context, 108)
  assert.deepEqual(run.dialogs.at(-1), {
    id: 'review', method: 'select', title: 'Review captures?', options: ['Allow', 'Deny'], approval: true
  })
  assert.equal(run.proc.respondDialog('other', 'Allow'), false)
  assert.equal(run.proc.respondDialog('review', 'yes'), false)
  assert.equal(run.proc.respondDialog('review', 'Allow'), true)
  assert.equal(run.proc.respondDialog('review', 'Allow'), false)
  await until(() => run.states.at(-1) === 'idle')
  assert.deepEqual(run.media, [['/project/one.png', '/project/outside clip.mp4']])
  assert.equal(run.dialogs.at(-1), null)
  assert.equal(run.output.match(/Ready\./g)?.length, 1)
  const transcript = (await readFile(cli.transcriptPath(session)!, 'utf8')).trim().split('\n').flatMap(cli.parser())
  assert.deepEqual(transcript.map((item) => item.k), ['user', 'tool', 'result', 'assistant', 'turn'])
  assert.equal(transcript[1].id, transcript[2].id)
  assert.equal((await cli.lastReply(session))?.text, 'Ready.')
  run.proc.kill()
  await run.exited

  const launch = await cli.resume({ ...session, agentId: sessionId })
  assert.ok(launch)
  const resumed = open(launch)
  t.after(() => resumed.proc.kill())
  await until(() => resumed.states.at(-1) === 'idle')
  assert.equal(resumed.threads[0], sessionId)
  const args = (await readLog()).filter((frame) => Array.isArray(frame.args))
  assert.deepEqual(args[0].args, ['--mode', 'rpc-ui', '--model', 'mock/test', '--thinking', 'low'])
  assert.deepEqual(args.at(-1)?.args, ['--mode', 'rpc-ui', '--resume', sessionId])
  assert.equal((await readLog()).filter((frame) => frame.type === 'prompt').length, 1)
  resumed.proc.kill()
  await resumed.exited
})

test('OMP persists edit diffs and todo details for the chat and session task indicator', async (t) => {
  const session = { id: 'edit-and-plan', dir, prompt: 'edit-and-plan' } as Session
  const run = open(await cli.start(session, { model: null, effort: null }))
  t.after(() => run.proc.kill())
  await until(() => run.states.includes('working') && run.states.at(-1) === 'idle')
  const transcript = (await readFile(cli.transcriptPath(session)!, 'utf8')).trim().split('\n').flatMap(cli.parser())
  const { rows } = chatRows(transcript)
  const plan = rows.find((row) => row.k === 'plan')
  assert.deepEqual(plan?.tasks, [
    { phase: 'Port', content: 'Draft', status: 'completed' },
    { phase: 'Port', content: 'Build', status: 'in_progress' },
    { phase: 'Port', content: 'Verify', status: 'pending' }
  ])
  assert.deepEqual(stepOf(tasksOf(transcript)), { text: 'Build', done: 1, total: 3 })
  const edits = rows.find((row) => row.k === 'tools')
  assert.equal(edits && summaryText(summarize(edits.calls)), 'Edited map.ts +1 −1')
})
test('OMP keeps embedded review images and external paths without attaching files', async (t) => {
  const session = { id: 'embedded-review', dir, prompt: 'compare' } as Session
  const run = open(await cli.start(session, { model: null, effort: null }), false)
  t.after(() => run.proc.kill())
  await until(() => run.dialogs.at(-1)?.id === 'review')
  assert.equal(run.proc.respondDialog('review', 'Allow'), true)
  await until(() => run.states.at(-1) === 'idle')
  const transcript = (await readFile(cli.transcriptPath(session)!, 'utf8')).trim().split('\n').flatMap(cli.parser())
  const result = transcript.find((item) => item.k === 'result')
  assert.equal(result?.text, 'Prepared pictures.\n/project/one.png\n/project/outside clip.mp4')
  assert.deepEqual(result?.images, ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='])
  const tools = chatRows(transcript).rows.find((row) => row.k === 'tools')
  assert.ok(tools)
  assert.deepEqual(summarize(tools.calls).images, result?.images)
  assert.deepEqual(run.media, [])
  run.proc.kill()
  await run.exited
})

test('OMP keeps a large chunked image and interrupts a turn with the native command', async (t) => {
  const session = { id: 'photo', dir, prompt: null } as Session
  const run = open(await cli.start(session, { model: null, effort: null }))
  t.after(() => run.proc.kill())
  const image = join(dir, 'sample.png')
  const bytes = Buffer.alloc(1_200_000, 47)
  const base64 = bytes.toString('base64')
  await writeFile(image, bytes)
  await run.proc.sendMessage?.('interrupt', [image], false)
  await until(() => run.states.at(-1) === 'working')
  run.proc.interrupt?.()
  await until(() => run.states.at(-1) === 'idle')
  const prompt = (await readLog()).find((frame) => frame.type === 'prompt' && frame.message === 'interrupt')
  assert.deepEqual(prompt?.images, [{ type: 'image', data: base64, mimeType: 'image/png' }])
  assert.equal(prompt?.streamingBehavior, 'steer')
  assert.ok((await readLog()).some((frame) => frame.type === 'negotiate_protocol' && frame.protocolVersion === 2))
  assert.ok((await readLog()).some((frame) => frame.type === 'abort'))
  const transcript = (await readFile(cli.transcriptPath(session)!, 'utf8')).trim().split('\n').flatMap(cli.parser())
  assert.equal(transcript[0].k, 'user')
  if (transcript[0].k === 'user') assert.deepEqual(transcript[0].images, [`data:image/png;base64,${base64}`])
  run.proc.kill()
  await run.exited
})

test('OMP publishes forms, sends form data, and reports a missing executable', async (t) => {
  const session = { id: 'form', dir, prompt: 'unsupported' } as Session
  const run = open(await cli.start(session, { model: null, effort: null }))
  t.after(() => run.proc.kill())
  await until(() => run.dialogs.at(-1)?.method === 'form')
  assert.match(run.dialogs.at(-1)?.html ?? '', /Choose the default map/)
  assert.equal(run.proc.respondDialog('form', 'hain'), false)
  assert.equal(run.proc.respondDialog('other', { map: 'hain' }), false)
  assert.equal(run.proc.respondDialog('form', { map: 'hain', count: 2 }), true)
  await until(() => run.states.at(-1) === 'idle')
  assert.deepEqual((await readLog()).find((frame) => frame.type === 'extension_ui_response' && frame.id === 'form'), {
    type: 'extension_ui_response', id: 'form', data: { map: 'hain', count: 2 }
  })
  assert.equal(run.dialogs.at(-1), null)
  run.proc.kill()
  await run.exited

  const missing = ompCli({ command: join(dir, 'missing-executable') })
  const failure = open(await missing.start({ ...session, id: 'missing', prompt: null }, { model: null, effort: null }))
  assert.deepEqual(await failure.exited, { exitCode: 1 })
  assert.match(failure.output, /ENOENT/)
})

test('OMP stops a child that sends chunks out of sequence', async (t) => {
  const session = { id: 'frames', dir, prompt: 'bad-chunk' } as Session
  const run = open(await cli.start(session, { model: null, effort: null }))
  t.after(() => run.proc.kill())
  assert.deepEqual(await run.exited, { exitCode: 1 })
  assert.match(run.output, /chunks out of sequence/)
})

test('OMP gets LARP\'s tools over the RPC pipe and LARP answers their calls', async (t) => {
  const ticket = { name: 'ticket', description: 'Read one ticket.', inputSchema: { type: 'object', required: ['key'], properties: { key: { type: 'string' } } } }
  let offered = [ticket]
  const calls: unknown[] = []
  let release = (): void => {}
  const withTools = ompCli({
    command: process.execPath,
    args: [fixture],
    tools: {
      list: async () => offered,
      call: async (session, name, args) => {
        calls.push([session.id, name, args])
        if (name === 'slow') await new Promise<void>((resolve) => { release = resolve })
        if (name !== 'ticket' && name !== 'slow') throw new Error(`${name}: not a tool LARP serves`)
        return { key: args.key, title: 'Harbour' }
      }
    }
  })
  const session = { id: 'tools', dir, prompt: 'ticket' } as Session
  const run = open(await withTools.start(session, { model: null, effort: null }))
  t.after(() => run.proc.kill())
  await until(() => run.output.includes('Got: '))
  assert.deepEqual(calls, [['tools', 'ticket', { key: 'DD-1' }]])
  assert.match(run.output, /Got: \{\s+"key": "DD-1",\s+"title": "Harbour"\s+\}/)
  const frames = await readLog()
  const set = frames.findLast((frame) => frame.type === 'set_host_tools')
  assert.deepEqual(set?.tools, [{ name: 'ticket', label: 'ticket', description: 'Read one ticket.', parameters: ticket.inputSchema }])
  // The tools are there before the first prompt.
  assert.ok(frames.lastIndexOf(set!) < frames.findLastIndex((frame) => frame.type === 'prompt'))

  // A tool LARP does not serve is refused, as an error result.
  await run.proc.sendMessage?.('unknown tool')
  await until(() => run.output.includes('Failed: rm: not a tool LARP serves'))

  // The user closed the board for sessions: after the turn OMP gets the empty set, once.
  offered = []
  await run.proc.sendMessage?.('plain')
  await until(() => run.output.split('Ready.').length > 1)
  await until(() => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).findLast((frame) => frame.type === 'set_host_tools')?.tools.length === 0)
  const sets = (await readLog()).filter((frame) => frame.type === 'set_host_tools').length
  await run.proc.sendMessage?.('plain')
  await until(() => run.output.split('Ready.').length > 2)
  assert.equal((await readLog()).filter((frame) => frame.type === 'set_host_tools').length, sets)

  // A call OMP cancelled gets no result.
  await run.proc.sendMessage?.('cancelled ticket')
  await until(() => calls.length === 3)
  release()
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal((await readLog()).filter((frame) => frame.type === 'host_tool_result').length, 2)
  run.proc.kill()
  await run.exited
})

test.after(() => rm(dir, { recursive: true, force: true }))
