// Claude Code behind AgentCli over @anthropic-ai/claude-agent-sdk (streaming input mode).
// Keeps Claude Code's native transcript (<config dir>/projects/<dir>/<id>.jsonl) and subagent files,
// replaces PTY screen-scraping and shell hooks with typed SDK control calls, in-process hooks and canUseTool.
import {
  query,
  type CanUseTool,
  type EffortLevel,
  type HookCallback,
  type HookCallbackMatcher,
  type HookEvent,
  type McpServerConfig,
  type Options as SdkOptions,
  type PermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type Settings as SdkSettings
} from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'
import { APP_ID } from '../shared/brand.mts'
import {
  buildPermissionPrompt,
  buildPlanPrompt,
  buildQuestionPrompt,
  parseAskQuestions,
  sdkModeOf,
  uiModeOf,
  type AskQuestionItem,
  type ClaudePrompt,
  type ClaudePromptAnswer
} from '../shared/claude-sdk.mts'
import { modelName } from '../shared/advisor.mts'
import type { Session, TranscriptItem, UnsentMessage } from '../shared/protocol.ts'
import { hookItems } from '../shared/tasks.mts'
import type { AgentCli, Launch, Role, SessionProcess } from './agent-cli.mts'
import { agentFile, agentTails, followAgents, runningAgents } from './agents.mts'
import { STATE } from './state.mts'
import { claudeParser, lastReply, transcriptPath } from './transcript.mts'

export type ClaudeQueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: SdkOptions }) => Query

export interface ClaudeAgentCallbacks {
  gate?: (s: Session, command: string) => Promise<{ blocked: boolean; message?: string }>
  preCompact?: (s: Session) => string
  afterCompact?: (s: Session) => string
}

export interface ClaudeAgentOptions {
  /** Path to a custom claude executable; when unset/default, the SDK's bundled binary is used. */
  claude?: string
  /** Whether `claude` was explicitly configured in config.json (passed to pathToClaudeCodeExecutable). */
  useCustomClaudeExecutable?: boolean
  /** Legacy/extra CLI arguments from config.json (e.g. --append-system-prompt, --mcp-config). */
  args: string[]
  /** Extra environment for every Claude Code session. */
  env?: Record<string, string>
  /** Link every session to claude.ai (Remote Control). */
  remoteControl?: boolean
  /** Auto-compact window (tokens) for every session; null = Claude Code's default. */
  autoCompactWindow: number | null
  /** The LARP MCP server definition, passed directly via SDK mcpServers. */
  mcp?: { command: string; args: string[]; env: Record<string, string> } | null
  /** Appended system prompt (e.g. task list instructions). */
  appendSystemPrompt?: string | null
  /** In-process daemon callbacks for helper gates and lead compaction hooks. */
  callbacks?: ClaudeAgentCallbacks
  /** Injectable query() factory for tests; defaults to @anthropic-ai/claude-agent-sdk's query. */
  queryFn?: ClaudeQueryFn
}

const VALID_EFFORTS = new Set<EffortLevel>(['low', 'medium', 'high', 'xhigh', 'max'])
const IMAGE_EXT: Record<string, 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'> = {
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
}
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

function asEffort(value: string | null | undefined): EffortLevel | undefined {
  return value && VALID_EFFORTS.has(value as EffortLevel) ? (value as EffortLevel) : undefined
}

/** Resume passes the model and effort the session last ran on. */
export function pickClaudeModel(s: Pick<Session, 'live'>): { model?: string; effort?: EffortLevel } {
  const model = s.live?.model || undefined
  const effort = asEffort(s.live?.effort)
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

/** Parse known CLI flags out of legacy `config.json` `args` into structured SDK options. */
export function parseLegacyArgs(args: string[]): {
  appendPrompts: string[]
  mcpServers: Record<string, McpServerConfig>
  extraArgs: Record<string, string | null>
} {
  const appendPrompts: string[] = []
  const mcpServers: Record<string, McpServerConfig> = {}
  const extraArgs: Record<string, string | null> = {}
  for (let i = 0; i < args.length; i++) {
    const token = args[i]
    if (!token.startsWith('--')) continue
    const eq = token.indexOf('=')
    const name = (eq > 0 ? token.slice(2, eq) : token.slice(2)).trim()
    const inlineVal = eq > 0 ? token.slice(eq + 1) : null
    const takeValue = (): string | null => {
      if (inlineVal !== null) return inlineVal
      if (i + 1 < args.length && !args[i + 1].startsWith('--')) return args[++i]
      return null
    }
    if (name === 'append-system-prompt') {
      const val = takeValue()
      if (val?.trim()) appendPrompts.push(val.trim())
    } else if (name === 'mcp-config') {
      const val = takeValue()
      if (val && existsSync(val)) {
        try {
          const parsed = JSON.parse(readFileSync(val, 'utf8')) as { mcpServers?: Record<string, McpServerConfig> }
          if (parsed.mcpServers && typeof parsed.mcpServers === 'object') Object.assign(mcpServers, parsed.mcpServers)
        } catch {
          /* ignore malformed external mcp-config */
        }
      }
    } else if (name) {
      const val = takeValue()
      extraArgs[name] = val
    }
  }
  return { appendPrompts, mcpServers, extraArgs }
}

/** Async push queue for streaming SDKUserMessage inputs into query(). */
class MessageQueue implements AsyncIterable<SDKUserMessage> {
  private buffer: SDKUserMessage[] = []
  private waiters: ((result: IteratorResult<SDKUserMessage>) => void)[] = []
  private closed = false

  push(msg: SDKUserMessage): void {
    if (this.closed) return
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: msg, done: false })
    else this.buffer.push(msg)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined as never, done: true })
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        if (this.buffer.length) return Promise.resolve({ value: this.buffer.shift()!, done: false })
        if (this.closed) return Promise.resolve({ value: undefined as never, done: true })
        return new Promise((resolve) => this.waiters.push(resolve))
      }
    }
  }
}

async function buildUserContent(text: string, images: string[]): Promise<SDKUserMessage['message']['content']> {
  if (!images.length) return text
  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; source: { type: 'base64'; media_type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string } }
  > = []
  let total = 0
  for (const file of images) {
    const mediaType = IMAGE_EXT[extname(file).toLowerCase()]
    if (!isAbsolute(file) || !mediaType) {
      blocks.push({ type: 'text', text: file })
      continue
    }
    const info = await stat(file)
    if (!info.isFile() || total + info.size > MAX_IMAGE_BYTES) throw new Error('Attached image exceeds the 20 MiB limit.')
    const data = await readFile(file)
    total += data.length
    blocks.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data: data.toString('base64') } })
  }
  if (text) blocks.push({ type: 'text', text })
  return blocks
}

type PendingPrompt = {
  id: string
  kind: 'permission' | 'plan' | 'question'
  tool: string
  input: Record<string, unknown>
  suggestions?: PermissionUpdate[]
  prompt: ClaudePrompt
  resolve: (result: PermissionResult) => void
  questions?: AskQuestionItem[]
  stepIndex?: number
  selected?: Set<number>
  answers?: Record<string, string>
}

type Notify = Parameters<Extract<Launch, { open: unknown }>['open']>[1]

function connect(
  s: Session,
  env: Record<string, string>,
  notify: Notify,
  opts: ClaudeAgentOptions,
  init: { model?: string; effort?: EffortLevel; resume: boolean; role: Role | null }
): SessionProcess {
  const io = new EventEmitter()
  const queue = new MessageQueue()
  const abort = new AbortController()
  const pending: PendingPrompt[] = []
  let closed = false
  let exitEmitted = false
  let inputBuf = ''
  let q: Query | null = null
  let currentLive: NonNullable<Session['live']> = {
    model: init.model ?? s.live?.model ?? '',
    modelName: init.model ? modelName(init.model, 'claude') : s.live?.modelName ?? '',
    effort: init.effort ?? s.live?.effort ?? null,
    context: s.live?.context ?? 0,
    window: s.live?.window ?? 0
  }
  let inAttention = false
  // What an earlier process never took goes in again first.
  let unsent: UnsentMessage[] = []
  const took = (gone: (m: UnsentMessage) => boolean): void => {
    const left = unsent.filter((m) => !gone(m))
    if (left.length === unsent.length) return
    unsent = left
    notify.unsent?.(unsent)
  }

  const emitExit = (exitCode: number): void => {
    if (exitEmitted) return
    exitEmitted = true
    closed = true
    while (pending.length) {
      const p = pending.shift()!
      p.resolve({ behavior: 'deny', message: 'Session ended' })
    }
    notify.claudePrompt?.(null)
    io.emit('exit', { exitCode })
  }

  const show = (text: string): void => {
    const safe = text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    if (!safe) return
    io.emit('data', safe.replace(/\n/g, '\r\n') + '\r\n')
  }

  const pushLive = (patch: Partial<NonNullable<Session['live']>>): void => {
    currentLive = { ...currentLive, ...patch }
    if (currentLive.model && !currentLive.modelName) currentLive.modelName = modelName(currentLive.model, 'claude')
    notify.live?.({ ...currentLive })
  }

  const publishPrompt = (): void => {
    const head = pending[0]?.prompt ?? null
    inAttention = !!head
    notify.claudePrompt?.(head)
  }

  const finishPrompt = (entry: PendingPrompt, result: PermissionResult): void => {
    const idx = pending.indexOf(entry)
    if (idx >= 0) pending.splice(idx, 1)
    publishPrompt()
    entry.resolve(result)
  }

  const canUseTool: CanUseTool = (toolName, toolInput, meta) => {
    if (closed || meta.signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'Session interrupted' })
    const id = randomUUID().slice(0, 12)
    return new Promise<PermissionResult>((resolve) => {
      let entry: PendingPrompt
      if (toolName === 'AskUserQuestion') {
        const questions = parseAskQuestions(toolInput)
        if (!questions.length) {
          resolve({ behavior: 'deny', message: 'No valid questions provided' })
          return
        }
        const selected = new Set<number>()
        const prompt = buildQuestionPrompt(id, questions, 0, selected)
        entry = { id, kind: 'question', tool: toolName, input: toolInput, prompt, resolve, questions, stepIndex: 0, selected, answers: {} }
      } else if (toolName === 'ExitPlanMode') {
        const prompt = buildPlanPrompt(id, toolInput)
        entry = { id, kind: 'plan', tool: toolName, input: toolInput, prompt, resolve }
      } else {
        const from = meta.agentID ? 'a subagent' : null
        const prompt = buildPermissionPrompt(id, toolName, toolInput, {
          title: meta.title,
          displayName: meta.displayName,
          description: meta.description,
          decisionReason: meta.decisionReason,
          blockedPath: meta.blockedPath,
          hasSuggestions: !!meta.suggestions?.length,
          from
        })
        entry = { id, kind: 'permission', tool: toolName, input: toolInput, suggestions: meta.suggestions, prompt, resolve }
      }
      pending.push(entry)
      publishPrompt()
      const onAbort = (): void => {
        if (!pending.includes(entry)) return
        finishPrompt(entry, { behavior: 'deny', message: 'Interrupted' })
      }
      meta.signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  const hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>> = {}
  const addHook = (event: HookEvent, matcher: HookCallbackMatcher): void => {
    hooks[event] ??= []
    hooks[event]!.push(matcher)
  }

  const onPromptSubmit: HookCallback = async (input) => {
    // Who started the turn is read with the status, so the payload has to be there first.
    const said = (input as { prompt?: string }).prompt ?? ''
    took((m) => !!m.text && said.includes(m.text))
    await notify.promptSubmitted?.(input as unknown as Record<string, unknown>)
    notify.state('working')
    return {}
  }
  addHook('UserPromptSubmit', { hooks: [onPromptSubmit] })

  const onCallActivity: HookCallback = async (input) => {
    const rec = input as unknown as Record<string, unknown>
    const isSubagent = typeof rec.agent_id === 'string' && typeof rec.agent_type === 'string'
    if (isSubagent && !inAttention) return {}
    if (!inAttention) notify.state('working')
    return {}
  }
  addHook('PreToolUse', { hooks: [onCallActivity] })
  addHook('PostToolUse', { hooks: [onCallActivity] })

  if (s.parent && s.gates?.length && opts.callbacks?.gate) {
    const checkGate = opts.callbacks.gate
    const gateHook: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {}
      const command = String((input.tool_input as { command?: unknown } | null)?.command ?? '')
      if (!command) return {}
      const result = await checkGate(s, command).catch(() => ({ blocked: false, message: '' }))
      if (!result.blocked) return {}
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: result.message || 'Blocked by gate'
        }
      }
    }
    addHook('PreToolUse', { matcher: 'Bash', hooks: [gateHook], timeout: 15 })
  }

  const onTaskHook: HookCallback = async (input) => {
    const items = hookItems(JSON.stringify(input))
    if (items.length) notify.tasks?.(items)
    return {}
  }
  addHook('PostToolUse', { matcher: 'TaskCreate|TaskUpdate|TodoWrite', hooks: [onTaskHook] })

  const onStopHook: HookCallback = async (input) => {
    await notify.turnStopped?.(input as unknown as Record<string, unknown>)
    return {}
  }
  addHook('Stop', { hooks: [onStopHook] })

  if (!s.parent && opts.callbacks?.preCompact) {
    const preCompact = opts.callbacks.preCompact
    addHook('PreCompact', {
      hooks: [
        async () => {
          const text = preCompact(s)
          return text ? { systemMessage: text } : {}
        }
      ]
    })
  }
  if (!s.parent && opts.callbacks?.afterCompact) {
    const afterCompact = opts.callbacks.afterCompact
    addHook('SessionStart', {
      matcher: 'compact',
      hooks: [
        async () => {
          const text = afterCompact(s)
          return text ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } } : {}
        }
      ]
    })
  }

  addHook('CwdChanged', {
    hooks: [
      async (input) => {
        if (input.hook_event_name === 'CwdChanged') {
          notify.cwd?.(input.new_cwd && input.new_cwd !== s.dir ? input.new_cwd : null)
        }
        return {}
      }
    ]
  })

  addHook('PostModelSwitch', {
    hooks: [
      async (input) => {
        if (input.hook_event_name === 'PostModelSwitch' && input.to_model) {
          pushLive({ model: input.to_model, modelName: modelName(input.to_model, 'claude') })
        }
        return {}
      }
    ]
  })

  const legacy = parseLegacyArgs(opts.args)
  const appendParts = [opts.appendSystemPrompt?.trim(), ...legacy.appendPrompts, init.role?.prompt?.text?.trim()].filter(
    (part): part is string => !!part
  )
  const append = appendParts.length ? appendParts.join('\n\n') : undefined

  const mcpServers: Record<string, McpServerConfig> = { ...legacy.mcpServers }
  if (opts.mcp) {
    mcpServers[APP_ID] = { command: opts.mcp.command, args: opts.mcp.args, env: opts.mcp.env }
  }

  const window = init.role?.window ?? opts.autoCompactWindow
  const settings: SdkSettings | undefined = window ? { autoCompactWindow: window } : undefined
  const permissionMode = init.role?.mode ? sdkModeOf(init.role.mode) ?? undefined : undefined
  const customExe = opts.useCustomClaudeExecutable && opts.claude ? opts.claude : undefined

  const sdkOptions: SdkOptions = {
    abortController: abort,
    cwd: s.dir,
    env: { ...env, ...(opts.env ?? {}) },
    ...(init.resume ? { resume: s.id } : { sessionId: s.id }),
    persistSession: true,
    settingSources: ['user', 'project', 'local'],
    systemPrompt: { type: 'preset', preset: 'claude_code', ...(append ? { append } : {}) },
    tools: init.role?.tools?.length ? init.role.tools : { type: 'preset', preset: 'claude_code' },
    ...(init.role?.addDirs.length ? { additionalDirectories: init.role.addDirs } : {}),
    ...(init.model ? { model: init.model } : {}),
    ...(init.effort ? { effort: init.effort } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(permissionMode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
    ...(settings ? { settings, settingsDelivery: customExe ? 'argv' : 'initialize' } : {}),
    ...(Object.keys(mcpServers).length ? { mcpServers } : {}),
    ...(Object.keys(legacy.extraArgs).length ? { extraArgs: legacy.extraArgs } : {}),
    ...(customExe ? { pathToClaudeCodeExecutable: customExe } : {}),
    perTaskStopAffordance: true,
    hooks,
    canUseTool,
    stderr: (chunk) => show(chunk.trimEnd())
  }

  const runQuery = opts.queryFn ?? query

  const handleMessage = (msg: SDKMessage): void => {
    if (closed) return
    const taken = (msg as { user_message_uuids?: string[] }).user_message_uuids
    if (taken?.length) took((m) => taken.includes(m.id))
    if (msg.type === 'system') {
      if (msg.subtype === 'init') {
        if (msg.cwd) notify.cwd?.(msg.cwd !== s.dir ? msg.cwd : null)
        if (msg.permissionMode) notify.claudeMode?.(uiModeOf(msg.permissionMode))
        pushLive({
          ...(msg.model ? { model: msg.model, modelName: modelName(msg.model, 'claude') } : {}),
          ...(msg.effort !== undefined ? { effort: msg.effort } : {})
        })
      } else if (msg.subtype === 'status') {
        if (msg.permissionMode) notify.claudeMode?.(uiModeOf(msg.permissionMode))
        if (msg.status === 'compacting') show('Compacting conversation…')
      } else if (msg.subtype === 'session_state_changed') {
        if (msg.state === 'running') notify.state('working')
        else if (msg.state === 'requires_action') notify.state('attention')
        else if (msg.state === 'idle') notify.state('idle')
      }
      return
    }
    if (msg.type === 'assistant') {
      const m = msg.message as {
        model?: string
        content?: Array<{ type?: string; text?: string; name?: string }>
        usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }
      }
      const u = m.usage
      const context = u
        ? Math.round(((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)) / 1000) * 1000
        : currentLive.context
      if (m.model || u) {
        pushLive({
          ...(m.model ? { model: m.model, modelName: modelName(m.model, 'claude') } : {}),
          context
        })
      }
      for (const block of m.content ?? []) {
        if (block.type === 'text' && block.text?.trim()) show(block.text)
        else if (block.type === 'tool_use' && block.name) show(`[${block.name}]`)
      }
      return
    }
    if (msg.type === 'result') {
      const usageEntries = Object.values(msg.modelUsage ?? {})
      const maxWindow = usageEntries.reduce((acc, entry) => Math.max(acc, entry.contextWindow ?? 0), 0)
      if (maxWindow) pushLive({ window: maxWindow })
      if (msg.is_error) {
        const errText = 'errors' in msg && Array.isArray(msg.errors) && msg.errors.length
          ? msg.errors.join('\n')
          : 'result' in msg && typeof msg.result === 'string' && msg.result
            ? msg.result
            : msg.subtype
        if (errText) show(`Claude Code error: ${errText}`)
      }
      if (msg.queued_turn_count === 0) took((m) => !fresh.has(m.id))
      fresh.clear()
      if (!msg.queued_turn_count && !pending.length) notify.state('idle')
    }
  }

  /** Sent since the last result message, which may have been on its way already and so not know them. */
  const fresh = new Set<string>()
  /** `later`: after the turn that runs. Without it Claude Code takes the message in at its next tool result. */
  const sendUserMessage = async (text: string, images: string[], later: boolean, id: string = randomUUID(), keep = true): Promise<void> => {
    if (closed) throw new Error('session is not running')
    const content = await buildUserContent(text, images)
    if (text.trim()) show(`› ${text.trim()}`)
    // A slash command fires no prompt hook, so nothing would say it was taken, and a restart would run it twice.
    if (keep && !text.trimStart().startsWith('/')) {
      fresh.add(id)
      unsent = [...unsent, { id, text, images }]
      notify.unsent?.(unsent)
    }
    queue.push({
      type: 'user',
      uuid: id as NonNullable<SDKUserMessage['uuid']>,
      session_id: s.id,
      parent_tool_use_id: null,
      priority: later ? 'later' : 'next',
      message: { role: 'user', content }
    })
  }

  /** Remote Control, as `claude --remote-control <name>` has it. The SDK ships the call without typing it. */
  const startRemote = async (query: Query): Promise<void> => {
    const enable = (query as unknown as { enableRemoteControl?: (on: boolean, name?: string) => Promise<{ session_url?: string } | undefined> }).enableRemoteControl
    if (!enable) return
    try {
      const r = await enable.call(query, true, s.name)
      if (!closed) notify.remote?.(r?.session_url ?? null)
    } catch (error) {
      if (!closed) show(`Remote Control is off: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  queueMicrotask(() => {
    if (closed) return
    show('Claude Code (Agent SDK)')
    if (currentLive.model) pushLive({})
    if (permissionMode) notify.claudeMode?.(uiModeOf(permissionMode))
    try {
      q = runQuery({ prompt: queue, options: sdkOptions })
    } catch (error) {
      show(error instanceof Error ? error.message : String(error))
      emitExit(1)
      return
    }
    if (!init.resume && s.prompt) {
      // Not kept: a session that never got its brief starts anew with it.
      void sendUserMessage(s.prompt, [], false, randomUUID(), false).catch((error) => {
        show(error instanceof Error ? error.message : String(error))
      })
    }
    if (init.resume)
      void (async () => {
        for (const m of s.unsent ?? []) await sendUserMessage(m.text, m.images, false, m.id)
      })().catch((error) => show(error instanceof Error ? error.message : String(error)))
    if (opts.remoteControl) void startRemote(q)
    void (async () => {
      try {
        for await (const msg of q!) {
          handleMessage(msg)
        }
        emitExit(0)
      } catch (error) {
        if (!closed && !abort.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error)
          // Its stderr is on the terminal already.
          show(message.split('. stderr:')[0])
          emitExit(Number(/exited with code (\d+)/.exec(message)?.[1] ?? 1))
        } else {
          emitExit(0)
        }
      }
    })()
  })

  const answerClaudePrompt = (id: string, answer: ClaudePromptAnswer): boolean => {
    const entry = pending[0]
    if (!entry || entry.id !== id) return false
    if (entry.kind === 'permission') {
      if (answer.kind === 'cancel') {
        finishPrompt(entry, { behavior: 'deny', message: 'Cancelled by user' })
        return true
      }
      if (answer.kind !== 'pick') return false
      const hasSuggestions = !!entry.suggestions?.length
      if (answer.index === 0) {
        finishPrompt(entry, { behavior: 'allow' })
        return true
      }
      if (hasSuggestions && answer.index === 1) {
        finishPrompt(entry, { behavior: 'allow', updatedPermissions: entry.suggestions })
        return true
      }
      finishPrompt(entry, { behavior: 'deny', message: answer.text?.trim() || 'Denied by user' })
      return true
    }
    if (entry.kind === 'plan') {
      if (answer.kind === 'cancel') {
        finishPrompt(entry, { behavior: 'deny', message: 'User cancelled plan approval' })
        return true
      }
      if (answer.kind !== 'pick') return false
      if (answer.index === 0) {
        notify.claudeMode?.('accept edits')
        finishPrompt(entry, {
          behavior: 'allow',
          updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
        })
        return true
      }
      if (answer.index === 1) {
        notify.claudeMode?.('manual')
        finishPrompt(entry, {
          behavior: 'allow',
          updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }]
        })
        return true
      }
      finishPrompt(entry, { behavior: 'deny', message: answer.text?.trim() || 'User rejected the plan and wants to keep planning.' })
      return true
    }
    // AskUserQuestion
    const questions = entry.questions ?? []
    const stepIndex = entry.stepIndex ?? 0
    const selected = entry.selected ?? new Set<number>()
    const answers = entry.answers ?? {}
    const current = questions[stepIndex]
    if (!current) {
      finishPrompt(entry, { behavior: 'deny', message: 'Invalid question state' })
      return true
    }
    if (answer.kind === 'cancel') {
      finishPrompt(entry, { behavior: 'deny', message: 'User dismissed the question' })
      return true
    }
    if (answer.kind === 'toggle' && current.multiSelect) {
      if (answer.index >= 0 && answer.index < current.options.length) {
        if (selected.has(answer.index)) selected.delete(answer.index)
        else selected.add(answer.index)
        entry.prompt = buildQuestionPrompt(entry.id, questions, stepIndex, selected)
        publishPrompt()
        return true
      }
      return false
    }
    let responseText = ''
    if (answer.kind === 'submit' && current.multiSelect) {
      const picked = [...selected].sort((a, b) => a - b).map((i) => current.options[i]?.label).filter(Boolean)
      if (answer.text?.trim()) picked.push(answer.text.trim())
      responseText = picked.join(', ')
    } else if (answer.kind === 'pick') {
      const choice = entry.prompt.choices[answer.index]
      if (!choice) return false
      if (choice.other) {
        responseText = answer.text?.trim() ?? ''
      } else if (current.multiSelect && choice.submit) {
        responseText = [...selected].sort((a, b) => a - b).map((i) => current.options[i]?.label).filter(Boolean).join(', ')
      } else {
        responseText = choice.label
      }
    } else {
      return false
    }
    answers[current.question] = responseText
    if (stepIndex + 1 < questions.length) {
      entry.stepIndex = stepIndex + 1
      entry.selected = new Set<number>()
      entry.prompt = buildQuestionPrompt(entry.id, questions, entry.stepIndex, entry.selected)
      publishPrompt()
      return true
    }
    finishPrompt(entry, { behavior: 'allow', updatedInput: { ...entry.input, answers } })
    return true
  }

  return {
    onData: (listener) => io.on('data', listener),
    onExit: (listener) => io.on('exit', listener),
    submit(text, images = []) {
      void sendUserMessage(text, images, false).catch((error) => show(error instanceof Error ? error.message : String(error)))
    },
    sendMessage: sendUserMessage,
    interrupt() {
      if (closed) return
      void q?.interrupt().catch(() => {})
    },
    compact() {
      if (closed) return false
      void sendUserMessage('/compact', [], false).catch((error) => show(error instanceof Error ? error.message : String(error)))
      return true
    },
    answerClaudePrompt,
    async setModel(model, effort) {
      if (closed || !q) throw new Error('session is not running')
      if (model !== null) {
        await q.setModel(model || undefined)
        pushLive({ model: model || '', modelName: model ? modelName(model, 'claude') : '' })
      }
      if (effort !== null) {
        const eff = asEffort(effort)
        await q.applyFlagSettings({ effortLevel: eff ?? null })
        pushLive({ effort: eff ?? null })
      }
    },
    async setMode(mode) {
      if (closed || !q) throw new Error('session is not running')
      const sdkMode = sdkModeOf(mode)
      if (!sdkMode) throw new Error(`unsupported permission mode: ${mode}`)
      const res = await q.setPermissionMode(sdkMode)
      const effective = uiModeOf(res?.mode ?? sdkMode)
      notify.claudeMode?.(effective)
      return effective
    },
    async backgroundTasks(toolUseId) {
      if (closed || !q) return false
      return q.backgroundTasks(toolUseId)
    },
    write(data) {
      if (closed) return
      if (data === '\x1b' || data === '\x03') {
        void q?.interrupt().catch(() => {})
        inputBuf = ''
        return
      }
      if (data === '\x02') {
        void q?.backgroundTasks().catch(() => {})
        return
      }
      const paste = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data)
      if (paste) {
        inputBuf += paste[1]
        return
      }
      if (data.startsWith('\x1b')) return
      for (const [i, line] of data.split(/\r\n|\r|\n/).entries()) {
        if (i > 0) {
          const text = inputBuf.trim()
          inputBuf = ''
          if (text) void sendUserMessage(text, [], false).catch((error) => show(error instanceof Error ? error.message : String(error)))
        }
        for (const ch of line) {
          if (ch === '\x7f' || ch === '\b') inputBuf = Array.from(inputBuf).slice(0, -1).join('')
          else if (ch >= ' ') inputBuf += ch
        }
      }
    },
    resize() {},
    kill() {
      if (closed) return
      closed = true
      queue.close()
      abort.abort()
      try {
        q?.close()
      } catch {
        /* ignore */
      }
      queueMicrotask(() => emitExit(0))
    }
  }
}

export function claudeAgentCli(opts: ClaudeAgentOptions): AgentCli {
  const path = (s: Session): string => transcriptPath(s.dir, s.id, s.configDir)
  return {
    kind: 'claude',
    async start(s, { model, effort, role }) {
      s.compactAt = role?.window ?? opts.autoCompactWindow
      s.remote = null
      return {
        open: (env, notify) =>
          connect(s, env, notify, opts, {
            model: model ?? undefined,
            effort: asEffort(effort),
            resume: false,
            role: role ?? null
          })
      }
    },
    async resume(s, role) {
      s.compactAt = role?.window ?? opts.autoCompactWindow
      s.remote = null
      const picked = pickClaudeModel(s)
      return {
        open: (env, notify) =>
          connect(s, env, notify, opts, {
            model: picked.model,
            effort: picked.effort,
            resume: true,
            role: role ?? null
          })
      }
    },
    transcriptPath: path,
    parser: (o) => claudeParser(o),
    lastReply: (s, raw) => lastReply(path(s), raw),
    runningAgents: (s) => runningAgents(s.dir, s.id, s.configDir),
    followAgents: (s, onItems) => followAgents(s.dir, s.id, onItems, s.configDir),
    agentFile: (s, agentId) => agentFile(s.dir, s.id, agentId, s.configDir),
    agentTails: (s) => agentTails(s.dir, s.id, s.configDir),
    readScreen: () => ({ working: null, mode: null, effort: null, prompt: null }),
    readLine: () => ({ live: null, cwd: null }),
    hookFile: (s) => join(STATE, `${s.id}.tasks.jsonl`),
    readHook: (line) => ({ items: hookItems(line) }),
    status: (sig) => (sig.pending ? 'attention' : sig.state === 'working' ? 'working' : sig.state === 'idle' ? 'waiting' : null),
    files: (s) => [`${s.id}.status`, `${s.id}.tasks.jsonl`, `${s.id}.prompt.json`, `${s.id}.stop.json`].map((f) => join(STATE, f))
  }
}
