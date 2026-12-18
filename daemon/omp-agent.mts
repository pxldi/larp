import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { appendFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'
import { VIEWABLE } from '../shared/media.mts'
import { ompEdits, ompTodos, type OmpDialog, type OmpDialogAnswer } from '../shared/omp.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { mediaOf } from '../shared/session-tools.mts'
import type { AgentCli, Launch, SessionProcess } from './agent-cli.mts'
import { object, OmpRpc, string, type RpcFrame } from './omp-rpc.mts'
import { ompAgentFile, ompAgentFiles, OmpSubagents, ompSubagentParser, staleOmpAgents } from './omp-subagents.mts'
import { STATE } from './state.mts'
import { preview, readLines, summary } from './transcript.mts'

type Notify = Parameters<Extract<Launch, { open: unknown }>['open']>[1] & {
  dialog?(dialog: OmpDialog | null): void
  media?(paths: string[]): void
}

type OmpProcess = SessionProcess & { respondDialog(id: string, value: OmpDialogAnswer): boolean }

/** A tool LARP itself serves to OMP (OMP's host tools): defined and answered over the RPC pipe. */
export interface OmpHostTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/**
 * The tools OMP sessions get from LARP. They travel over the pipe LARP already holds to OMP, so OMP runs no LARP
 * MCP server and a sandboxed OMP needs no way to the daemon's socket. A call arrives on its session's own pipe:
 * the session cannot name another one.
 */
export interface OmpHostTools {
  list(s: Session): Promise<OmpHostTool[]>
  call(s: Session, name: string, args: Record<string, unknown>): Promise<unknown>
}

interface Options {
  command?: string
  /** Arguments before LARP's RPC flags. For omp-game use ['--']. */
  args?: string[]
  tools?: OmpHostTools
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const IMAGE_EXT: Record<string, string> = { '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const TRANSCRIPT = (s: Session): string => join(STATE, `${s.id}.omp.jsonl`)
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const strings = (value: unknown): string[] => list(value).filter((entry): entry is string => typeof entry === 'string')

function parse(line: string): TranscriptItem[] {
  try {
    const item = JSON.parse(line) as TranscriptItem | null
    return item?.k ? [item] : []
  } catch {
    return []
  }
}

async function lastReply(s: Session, raw = 0): Promise<Session['last']> {
  const path = TRANSCRIPT(s)
  const size = await stat(path).then((info) => info.size, () => 0)
  const { lines } = await readLines(path, Math.max(0, size - Math.max(raw * 2, 400_000)))
  const reply = lines.flatMap(parse).findLast((item) => item.k === 'assistant' && item.text.trim())
  return reply?.k === 'assistant' ? { text: raw ? reply.text.slice(0, raw) : preview(reply.text), at: reply.at } : null
}

async function imageBlocks(paths: string[]): Promise<RpcFrame[]> {
  const images: RpcFrame[] = []
  let total = 0
  for (const path of paths) {
    const mimeType = IMAGE_EXT[extname(path).toLowerCase()]
    if (!isAbsolute(path) || !mimeType) throw new Error('OMP accepts PNG, JPEG, GIF, and WebP attachments.')
    const info = await stat(path)
    if (!info.isFile() || total + info.size > MAX_IMAGE_BYTES) throw new Error('OMP accepts up to 8 MiB of image attachments per message.')
    const image = await readFile(path)
    total += image.length
    if (total > MAX_IMAGE_BYTES) throw new Error('OMP accepts up to 8 MiB of image attachments per message.')
    images.push({ type: 'image', data: image.toString('base64'), mimeType })
  }
  return images
}

function contentOf(content: unknown): { text: string; images?: string[] } {
  if (typeof content === 'string') return { text: content }
  const texts: string[] = []
  const images: string[] = []
  for (const part of list(content)) {
    const block = object(part)
    if (block?.type === 'text') texts.push(string(block.text))
    if (block?.type !== 'image') continue
    const type = string(block.mimeType)
    const data = string(block.data)
    if (VIEWABLE.test(type) && data && data.length <= 12_000_000) images.push(`data:${type};base64,${data}`)
  }
  return { text: texts.join('\n'), ...(images.length ? { images } : {}) }
}

function dialogOf(frame: RpcFrame): OmpDialog | null {
  const id = string(frame.id)
  const { method } = frame
  if (!id || (method !== 'select' && method !== 'confirm' && method !== 'input' && method !== 'editor')) return null
  const options = strings(frame.options)
  if (method === 'select' && (!options.length || frame.selectionMarker === 'checkbox')) return null
  return {
    id,
    method,
    title: string(frame.title) || 'Oh My Pi',
    ...(method === 'select' ? { options } : {}),
    ...(frame.approval === true ? { approval: true } : {}),
    ...(typeof frame.message === 'string' ? { message: frame.message } : {}),
    ...(typeof frame.placeholder === 'string' ? { placeholder: frame.placeholder } : {}),
    ...(typeof frame.prefill === 'string' ? { prefill: frame.prefill } : {}),
    ...(frame.secret === true ? { secret: true } : {})
  }
}

function connect(s: Session, env: Record<string, string>, notify: Notify, command: string, args: string[], resumeId: string | null, tools?: OmpHostTools): OmpProcess {
  const io = new EventEmitter()
  const dialogs = new Map<string, OmpDialog>()
  const publishDialog = (): void => notify.dialog?.(dialogs.values().next().value ?? null)
  const runId = randomUUID()
  const now = (): string => new Date().toISOString()
  const calls = new Map<string, string>()
  let queued: string[] = []
  let thread: string | null = null
  let turnStart: number | null = null
  let stopped = false
  let input = ''
  let streamed = false

  const show = (text: string): void => {
    const safe = text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    io.emit('data', safe.replace(/\n/g, '\r\n'))
  }
  const record = (item: TranscriptItem): void => appendFileSync(TRANSCRIPT(s), JSON.stringify(item) + '\n', { mode: 0o600 })
  const note = (text: string): void => {
    if (!text || stopped) return
    record({ k: 'assistant', id: randomUUID(), at: now(), text })
    show(`${text}\n`)
  }
  const report = (error: unknown): void => note(`OMP: ${error instanceof Error ? error.message : String(error)}`)
  const setThread = (id: string): void => {
    if (!id || id === thread) return
    thread = id
    notify.thread(id)
  }
  const finishTurn = (): void => {
    if (turnStart !== null) record({ k: 'turn', id: randomUUID(), at: now(), ms: Date.now() - turnStart })
    turnStart = null
  }
  const syncState = async (): Promise<void> => {
    const state = object(await rpc.ask({ type: 'get_state' }))
    if (stopped || !state) return
    setThread(string(state.sessionId))
    const model = object(state.model)
    const modelId = string(model?.id)
    const provider = string(model?.provider)
    const usage = object(state.contextUsage)
    if (modelId) notify.live?.({
      model: provider ? `${provider}/${modelId}` : modelId,
      modelName: string(model?.name) || modelId,
      effort: string(state.thinkingLevel) || null,
      context: typeof usage?.tokens === 'number' ? usage.tokens : 0,
      window: typeof usage?.contextWindow === 'number' ? usage.contextWindow : typeof model?.contextWindow === 'number' ? model.contextWindow : 0
    })
  }
  const refresh = (): void => { void syncState().catch((error) => stopped || report(error)) }

  /** The host tools as OMP has them. OMP keeps a set until the next set_host_tools, so only a change is sent. */
  let hostTools = '[]'
  const hostCalls = new Set<string>()
  const syncTools = async (): Promise<void> => {
    if (!tools) return
    const defs = (await tools.list(s)).map((tool) => ({ name: tool.name, label: tool.name, description: tool.description, parameters: tool.inputSchema }))
    const next = JSON.stringify(defs)
    if (stopped || next === hostTools) return
    await rpc.ask({ type: 'set_host_tools', tools: defs })
    hostTools = next
  }
  const hostToolCall = (frame: RpcFrame): void => {
    const id = string(frame.id)
    if (!id || !tools) return
    hostCalls.add(id)
    const answer = (text: string, isError = false): void => {
      // OMP cancelled the call (host_tool_cancel) or stopped: it takes no result for this id any more.
      if (!hostCalls.delete(id) || stopped) return
      rpc.send({ type: 'host_tool_result', id, result: { content: [{ type: 'text', text }] }, ...(isError ? { isError: true } : {}) })
    }
    tools.call(s, string(frame.toolName), { ...object(frame.arguments) }).then(
      (result) => answer(typeof result === 'string' ? result : JSON.stringify(result, null, 1)),
      (error) => answer(error instanceof Error ? error.message : String(error), true)
    )
  }

  const uiRequest = (frame: RpcFrame): void => {
    if (frame.method === 'cancel') {
      if (dialogs.delete(string(frame.targetId))) publishDialog()
      return
    }
    const dialog = dialogOf(frame)
    if (dialog && notify.dialog) {
      dialogs.set(dialog.id, dialog)
      publishDialog()
      return
    }
    if (frame.method === 'notify') {
      note(string(frame.message))
      return
    }
    if (['select', 'confirm', 'input', 'editor', 'ask', 'form'].includes(string(frame.method)) && typeof frame.id === 'string') {
      rpc.send({ type: 'extension_ui_response', id: frame.id, cancelled: true })
      note(`OMP cancelled an unsupported ${string(frame.method)} dialog.`)
    }
  }

  const recordMessage = (frame: RpcFrame): void => {
    const message = object(frame.message)
    if (!message || message.display === false || message.hidden === true) return
    const content = contentOf(message.content)
    const id = `${runId}:${string(frame.messageId) || randomUUID()}`
    if (message.role === 'user' && (content.text.trim() || content.images?.length)) {
      record({ k: 'user', id, at: now(), ...content })
      show(`› ${content.text}\n`)
    }
    if (message.role === 'assistant' && content.text.trim()) {
      const model = string(message.model)
      record({ k: 'assistant', id, at: now(), text: content.text, ...(model ? { model } : {}) })
      show(streamed ? '\n' : `${content.text}\n`)
    }
    if (message.role === 'assistant') streamed = false
  }

  const recordTool = (frame: RpcFrame): void => {
    const key = string(frame.toolCallId)
    const tool = string(frame.toolName)
    if (!key || !tool) return
    if (frame.type === 'tool_execution_start') {
      const args = { ...object(frame.args) }
      const kind = { bash: 'Bash', read: 'Read', write: 'Write', edit: 'Edit', apply_patch: 'Edit', grep: 'Grep', find: 'Glob', web_search: 'WebSearch' }[tool] ?? tool
      if (typeof args.path === 'string' && ['Read', 'Write', 'Edit'].includes(kind)) args.file_path ??= args.path
      const hint = summary(kind, args)
      const id = `${runId}:tool:${key}`
      calls.set(key, id)
      record({ k: 'tool', id, at: now(), name: kind, tool: kind, summary: hint, args })
      show(`${hint || kind}\n`)
      return
    }
    const id = calls.get(key)
    if (!id) return
    calls.delete(key)
    const result = object(frame.result)
    const content = contentOf(result?.content ?? frame.result)
    const details = object(result?.details)
    const edits = tool === 'edit' || tool === 'apply_patch' ? ompEdits(details) : undefined
    const todos = tool === 'todo' && frame.isError !== true ? ompTodos(details?.phases) : undefined
    const paths = frame.isError === false && tool === 'game_review'
      ? [...new Set(strings(details?.paths).filter((path) => isAbsolute(path) && mediaOf(path) && !/[\x00-\x1f\x7f]/.test(path)))]
      : []
    const text = content.text.slice(-32_000)
    const missing = paths.filter((path) => !text.includes(path))
    // Preserve the reviewed paths even when the session cannot attach them as files.
    const resultText = [text, ...missing].filter(Boolean).join('\n')
    record({
      k: 'result', id, at: now(), ok: frame.isError !== true, ...content, text: resultText,
      ...(edits ? { ompEdits: edits } : {}), ...(todos ? { ompTodos: todos } : {})
    })
    if (paths.length) notify.media?.(paths)
  }

  const subagents = new OmpSubagents(s)
  const recordAgents = (items: TranscriptItem[]): void => {
    if (!items.length) return
    items.forEach(record)
    notify.agents?.(subagents.running(), {})
  }
  /** After a daemon restart the cards of the previous OMP process are still at work in the transcript. */
  const endStaleAgents = async (): Promise<void> => {
    const path = TRANSCRIPT(s)
    const size = await stat(path).then((info) => info.size, () => 0)
    const { lines } = await readLines(path, Math.max(0, size - 4_000_000))
    staleOmpAgents(lines.flatMap(parse), now()).forEach(record)
  }

  const queueChanged = (frame: RpcFrame): void => {
    const next = [...strings(frame.steering), ...strings(frame.followUp)]
    if (queued.length === next.length && queued.every((value, i) => value === next[i])) return
    // OMP can move entries between queues in one update. Rebuild the chips from the server's order.
    if (queued.length) record({ k: 'queue', id: randomUUID(), at: now(), op: 'popAll' })
    for (const text of next) record({ k: 'queue', id: randomUUID(), at: now(), op: 'enqueue', text })
    queued = next
  }

  const handle = (frame: RpcFrame): void => {
    if (stopped) return
    switch (frame.type) {
      case 'extension_ui_request':
        uiRequest(frame)
        break
      case 'agent_start':
        turnStart ??= Date.now()
        notify.state('working')
        break
      case 'agent_end':
        if (frame.yielded === true || (frame.yielded == null && frame.isTerminal !== false)) finishTurn()
        if (frame.isTerminal !== false) {
          finishTurn()
          notify.state('idle')
          refresh()
          // The user may have opened or closed a board for sessions meanwhile.
          void syncTools().catch(() => {})
        }
        break
      case 'host_tool_call':
        hostToolCall(frame)
        break
      case 'host_tool_cancel':
        hostCalls.delete(string(frame.targetId))
        break
      case 'subagent_lifecycle':
      case 'subagent_progress':
        recordAgents(subagents.frame(frame, now()))
        break
      case 'session_settled':
        finishTurn()
        notify.state('idle')
        break
      case 'model_changed':
      case 'thinking_level_changed':
      case 'session_info_update':
        refresh()
        break
      case 'message_update': {
        const update = object(frame.assistantMessageEvent)
        if (update?.type !== 'text_delta') break
        streamed = true
        show(string(update.delta))
        break
      }
      case 'message_end':
        recordMessage(frame)
        break
      case 'tool_execution_start':
      case 'tool_execution_end':
        recordTool(frame)
        break
      case 'queue_update':
        queueChanged(frame)
        break
      case 'auto_compaction_end':
      case 'manual_compaction_end':
        if (frame.aborted !== true && !frame.error) record({ k: 'compact', id: randomUUID(), at: now(), text: 'OMP compacted the conversation.' })
        break
      case 'prompt_result':
        if (frame.status === 'error') report(object(frame.error)?.message ?? 'The prompt failed.')
        break
      case 'notice':
        if (frame.level === 'error' || frame.level === 'warning') note(string(frame.message))
        break
      case 'command_output':
        note(string(frame.text) || string(frame.message))
        break
    }
  }

  const rpc = new OmpRpc(command, args, s.dir, env, handle, show, (event) => {
    stopped = true
    if (dialogs.size) { dialogs.clear(); publishDialog() }
    recordAgents(subagents.stop(now()))
    // A native exit can interrupt a pending tool. Keep its transcript as it appeared before the exit.
    io.emit('exit', event)
  })

  // Sent first and not waited for: an OMP that does not know the subscription shows no agent cards and works as before.
  void rpc.ask({ type: 'set_subagent_subscription', level: 'progress' }).catch(() => {})
  // Before the first prompt, so the first model call already has the tools. A failure costs the tools only.
  const startup = syncTools().catch((error) => note(`OMP did not take LARP's tools: ${error instanceof Error ? error.message : String(error)}`))
    .then(() => resumeId ? endStaleAgents().catch(() => {}) : undefined)
    .then(syncState).then(() => {
    if (!stopped && turnStart === null) notify.state('idle')
    return true
  }, (error) => {
    report(error)
    rpc.close()
    return false
  })
  async function sendMessage(text: string, images: string[] = [], queue = true): Promise<void> {
    if (!text.trim() && !images.length) return
    if (!await startup || stopped) throw new Error('OMP is not running.')
    if (dialogs.size) throw new Error('Answer the OMP dialog before sending a message.')
    const attachments = await imageBlocks(images)
    if (dialogs.size) throw new Error('Answer the OMP dialog before sending a message.')
    await rpc.ask({ type: 'prompt', message: text, streamingBehavior: queue ? 'followUp' : 'steer', ...(attachments.length ? { images: attachments } : {}) })
  }
  const submit = (text: string, images: string[] = []): void => { void sendMessage(text, images).catch(report) }
  const interrupt = (): void => {
    if (stopped) return
    input = ''
    void rpc.ask({ type: 'abort' }).catch(report)
  }

  if (!resumeId && s.prompt) submit(s.prompt)
  return {
    onData: (listener) => io.on('data', listener),
    onExit: (listener) => io.on('exit', listener),
    submit,
    sendMessage,
    interrupt,
    respondDialog(id, value) {
      if (id !== dialogs.keys().next().value) return false
      const dialog = dialogs.get(id)!
      const response = value === null ? { cancelled: true }
        : dialog.method === 'confirm' && typeof value === 'boolean' ? { confirmed: value }
        : dialog.method !== 'confirm' && typeof value === 'string' && (dialog.method !== 'select' || dialog.options?.includes(value)) ? { value }
        : null
      if (!response || !rpc.send({ type: 'extension_ui_response', id, ...response })) return false
      dialogs.delete(id)
      publishDialog()
      return true
    },
    compact() {
      if (!thread || stopped || turnStart !== null || dialogs.size) return false
      void rpc.ask({ type: 'compact' }, 180_000).then(refresh, report)
      return true
    },
    write(data) {
      if (stopped) return
      if (data === '\x1b' || data === '\x03') { interrupt(); return }
      // Terminal input cannot answer an approval. It stays empty while a native dialog is open.
      if (dialogs.size) return
      const paste = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data)
      if (paste) { input += paste[1]; return }
      if (data.startsWith('\x1b')) return
      for (const [i, line] of data.split(/\r\n|\r|\n/).entries()) {
        if (i > 0) { submit(input); input = '' }
        for (const ch of line) {
          if (ch === '\x7f' || ch === '\b') input = Array.from(input).slice(0, -1).join('')
          else if (ch >= ' ') input += ch
        }
      }
    },
    resize() {},
    kill() {
      if (stopped) return
      stopped = true
      rpc.send({ type: 'abort' })
      rpc.close()
      finishTurn()
      recordAgents(subagents.stop(now()))
    }
  }
}

export function ompCli(options: Options = {}): AgentCli {
  const open = (s: Session, model: string | null, effort: string | null, resumeId: string | null): Launch => {
    const command = options.command ?? 'omp'
    const args = [
      ...(options.args ?? []), '--mode', 'rpc-ui',
      ...(resumeId ? ['--resume', resumeId] : []),
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--thinking', effort] : [])
    ]
    return { open: (env, notify) => connect(s, env, notify, command, args, resumeId, options.tools) }
  }
  return {
    kind: 'omp',
    async start(s, { model, effort }) {
      if (s.parent) throw new Error('OMP is available for regular sessions only.')
      return open(s, model, effort, null)
    },
    async resume(s) {
      if (s.parent) throw new Error('OMP is available for regular sessions only.')
      if (!s.agentId || !/^[\w-]+$/.test(s.agentId)) return null
      return open(s, null, null, s.agentId)
    },
    transcriptPath: TRANSCRIPT,
    parser: (o) => o?.sidechain ? ompSubagentParser() : parse,
    lastReply,
    runningAgents: async () => null,
    followAgents: () => () => {},
    agentFile: ompAgentFile,
    readScreen: () => ({ working: null, mode: null, effort: null, prompt: null }),
    readLine: () => ({ live: null, cwd: null }),
    hookFile: (s) => join(STATE, `${s.id}.hooks.jsonl`),
    readHook: () => ({}),
    status: (signal) => signal.pending ? 'attention' : signal.state === 'working' ? 'working' : signal.state === 'idle' ? 'waiting' : null,
    files: (s) => [TRANSCRIPT(s), join(STATE, `${s.id}.status`), ompAgentFiles(s)]
  }
}
