import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const line = (frame) => process.stdout.write(JSON.stringify(frame) + '\n')
let protocol = 1
let frameNumber = 0
const send = (frame) => {
  const bytes = Buffer.from(JSON.stringify(frame))
  if (protocol !== 2 || bytes.length < 1_048_576) return line(frame)
  const chunkSize = 700_000
  const count = Math.ceil(bytes.length / chunkSize)
  const chunkId = 'chunk-' + ++frameNumber
  for (let index = 0; index < count; index++) {
    line({ type: 'rpc_chunk', chunkId, index, count, byteLength: bytes.length, data: bytes.subarray(index * chunkSize, (index + 1) * chunkSize).toString('base64') })
  }
}

const reply = (command, data) => send({ type: 'response', command: command.type, id: command.id, success: true, data })
const sessionId = 'c28b1411-ca77-4b12-9bb3-e7c63123ab6b'
let count = 0

appendFileSync(process.env.OMP_TEST_LOG, JSON.stringify({ args: process.argv.slice(2) }) + '\n')
send({ type: 'ready', supportedProtocolVersions: [1, 2], maxReassembledFrameBytes: 64 * 1024 * 1024 })
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
lines.on('line', (input) => {
  const cmd = JSON.parse(input)
  appendFileSync(process.env.OMP_TEST_LOG, JSON.stringify(cmd) + '\n')
  if (cmd.type === 'negotiate_protocol') {
    reply(cmd, { protocolVersion: 2 })
    protocol = 2
  }
  if (cmd.type === 'get_state') {
    reply(cmd, {
      sessionId, model: { id: 'test', name: 'Test', provider: 'mock', contextWindow: 16384 },
      thinkingLevel: 'low', contextUsage: { tokens: 108, contextWindow: 16384 }
    })
  }
  if (cmd.type === 'prompt') {
    reply(cmd)
    const id = 'prompt-' + ++count
    send({ type: 'agent_start' })
    send({ type: 'message_end', messageId: id, message: { role: 'user', content: [{ type: 'text', text: cmd.message }, ...(cmd.images ?? [])] } })
    if (cmd.message === 'edit-and-plan') {
      send({ type: 'tool_execution_start', toolCallId: 'plan', toolName: 'todo', args: { op: 'done', task: 'Draft' } })
      send({ type: 'tool_execution_end', toolCallId: 'plan', toolName: 'todo', isError: false, result: {
        content: [{ type: 'text', text: 'Summary not needed when details are present.' }],
        details: { phases: [{ name: 'Port', tasks: [{ content: 'Draft', status: 'completed' }, { content: 'Build', status: 'in_progress' }, { content: 'Verify', status: 'pending' }] }] }
      } })
      send({ type: 'tool_execution_start', toolCallId: 'edit', toolName: 'edit', args: { input: '@@:open map.ts\n@@:find\nold\n@@:rep\nnew' } })
      send({ type: 'tool_execution_end', toolCallId: 'edit', toolName: 'edit', isError: false, result: {
        content: [{ type: 'text', text: 'Edit applied.' }],
        details: { path: '/project/map.ts', diff: '-1|old\n+1|new' }
      } })
    }
    if (cmd.message === 'compare') {
      send({ type: 'tool_execution_start', toolCallId: 'tool1', toolName: 'game_review', args: { paths: ['/project/one.png'] } })
      send({ type: 'extension_ui_request', id: 'review', title: 'Review captures?', method: 'select', options: ['Allow', 'Deny'], approval: true })
      return
    }
    if (cmd.message === 'unsupported') {
      send({ type: 'extension_ui_request', id: 'form', method: 'form', html: '<form><p>Choose the default map.</p><fieldset><legend>Map</legend><label><input type="radio" name="map" value="hain" required>Hain</label><label><input type="radio" name="map" value="hafen">Hafen</label></fieldset><input type="number" name="count" value="2"></form>' })
      return
    }
    if (cmd.message === 'bad-chunk') {
      line({ type: 'rpc_chunk', chunkId: 'damaged', index: 2, count: 3, byteLength: 10, data: 'YWJj' })
      return
    }
    if (cmd.message === 'interrupt') return
    if (cmd.message === 'ticket' || cmd.message === 'cancelled ticket') {
      send({ type: 'host_tool_call', id: 'host1', toolCallId: 'tool2', toolName: cmd.message === 'ticket' ? 'ticket' : 'slow', arguments: { key: 'DD-1' } })
      if (cmd.message === 'cancelled ticket') send({ type: 'host_tool_cancel', id: 'cancel1', targetId: 'host1' })
      return
    }
    if (cmd.message === 'helpers') {
      const base = { agent: 'task', agentSource: 'bundled', parentToolCallId: 'tool9', detached: true, sessionFile: process.env.OMP_TEST_AGENT_FILE }
      const progress = (id, index, more) => ({ type: 'subagent_progress', payload: { ...base, index, assignment: `Polish the ${id} quarter.\nKeep the court open.`, progress: { id, index, status: 'running', recentTools: [], recentOutput: [], toolCount: 0, resolvedModelIdentity: 'openai-codex/gpt-test', ...more } } })
      send({ type: 'tool_execution_start', toolCallId: 'tool9', toolName: 'task', args: { context: 'Harbour', tasks: [{ id: 'Kreide' }, { id: 'Lazarett' }] } })
      send({ type: 'subagent_lifecycle', payload: { ...base, id: 'Kreide', index: 0, status: 'started' } })
      send({ type: 'subagent_lifecycle', payload: { ...base, id: 'Lazarett', index: 1, status: 'started' } })
      send(progress('Kreide', 0, {}))
      send(progress('Kreide', 0, { streaming: { kind: 'call', tool: 'bash' } }))
      send(progress('Kreide', 0, { toolCount: 1, recentTools: [{ tool: 'bash', args: 'make shaders', argsKey: 'command', isError: false, endMs: 5 }] }))
      // The same state again: no new row.
      send(progress('Kreide', 0, { toolCount: 1, recentTools: [{ tool: 'bash', args: 'make shaders', argsKey: 'command', isError: false, endMs: 5 }] }))
      send(progress('Kreide', 0, { status: 'completed', toolCount: 2, recentTools: [{ tool: 'read', args: '/repo/kit.py', argsKey: 'path', isError: false, endMs: 9 }, { tool: 'bash', args: 'make shaders', argsKey: 'command', isError: false, endMs: 5 }], recentOutput: ['is the stepped gable.', 'The focal point'] }))
      send({ type: 'subagent_lifecycle', payload: { ...base, id: 'Kreide', index: 0, status: 'completed' } })
      if (process.env.OMP_TEST_HELPERS === 'abort') send({ type: 'subagent_lifecycle', payload: { ...base, id: 'Lazarett', index: 1, status: 'aborted' } })
      send({ type: 'tool_execution_end', toolCallId: 'tool9', toolName: 'task', isError: false, result: { content: [{ type: 'text', text: 'Kreide done' }] } })
      send({ type: 'agent_end', isTerminal: true })
      return
    }
    if (cmd.message === 'unknown tool') {
      send({ type: 'host_tool_call', id: 'host2', toolCallId: 'tool3', toolName: 'rm', arguments: {} })
      return
    }
    send({ type: 'message_end', messageId: id + '-answer', message: { role: 'assistant', content: [{ type: 'text', text: 'Ready.' }], model: 'test' } })
    send({ type: 'agent_end' })
  }
  if (cmd.type === 'extension_ui_response' && cmd.id === 'review') {
    send({ type: 'tool_execution_end', toolCallId: 'tool1', toolName: 'game_review', isError: false, result: {
      content: [
        { type: 'text', text: 'Prepared pictures.\n/project/one.png' },
        { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==' }
      ],
      details: { paths: process.env.OMP_TEST_REVIEW_PATHS ? JSON.parse(process.env.OMP_TEST_REVIEW_PATHS) : ['/project/one.png', '/project/outside clip.mp4', '/project/outside clip.mp4', 'relative.png', '/project/config.txt'] }
    } })
    send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Ready.' } })
    send({ type: 'message_end', messageId: 'compare-answer', message: { role: 'assistant', content: [{ type: 'text', text: 'Ready.' }], model: 'test' } })
    send({ type: 'agent_end', isTerminal: true, yielded: true })
  }
  if (cmd.type === 'extension_ui_response' && cmd.id === 'form') send({ type: 'agent_end', isTerminal: true })
  if (cmd.type === 'set_subagent_subscription') reply(cmd, { level: cmd.level })
  if (cmd.type === 'set_host_tools') reply(cmd, { toolNames: cmd.tools.map((tool) => tool.name) })
  if (cmd.type === 'host_tool_result') {
    send({ type: 'message_end', messageId: cmd.id + '-answer', message: { role: 'assistant', content: [{ type: 'text', text: (cmd.isError ? 'Failed: ' : 'Got: ') + cmd.result.content[0].text }], model: 'test' } })
    send({ type: 'agent_end', isTerminal: true })
  }
  if (cmd.type === 'abort') {
    reply(cmd)
    send({ type: 'agent_end', isTerminal: true })
  }
})
