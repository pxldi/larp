// One Antigravity process over the Agent Client Protocol: `agy acp` speaks JSON-RPC on stdin and stdout. It carries
// prompts, permission requests, model, effort and mode. The chat itself comes from the transcript agy writes.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { buildQuestionPrompt, parseAskQuestions, type AskQuestionItem, type ClaudePrompt, type ClaudePromptAnswer } from '../shared/claude-sdk.mts'
import type { Session } from '../shared/protocol.ts'
import type { Launch, SessionProcess } from './agent-cli.mts'
import { toolCall } from './agy-transcript.mts'
import { summary } from './transcript.mts'

type Notify = Parameters<Extract<Launch, { open: unknown }>['open']>[1]
type Obj = Record<string, unknown>

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])

/** A control request (not a prompt, which runs as long as its turn) that gets no answer fails after this long. */
const ASK_MS = 60_000
/** agy ends by itself once its stdin closes; after this long it is killed. */
const KILL_MS = 3000
const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const IMAGE_TYPE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

const UI_MODE: Record<string, string> = { default: 'manual', 'accept-edits': 'accept edits', auto: 'auto', plan: 'plan' }

/** A ModeMenu label or a helper's mode as agy's own mode; null when agy has none like it. */
export function agyModeOf(mode: string | null | undefined): string | null {
  if (mode === 'acceptEdits') return 'accept-edits'
  return Object.keys(UI_MODE).find((k) => k === mode || UI_MODE[k] === mode) ?? null
}

/**
 * A model as agy's two options, model and effort. Takes the slugs of `agy models` ("claude-sonnet-5-5-low") and the
 * names sessions from the terminal days kept ("Claude Sonnet 5.5 (Low)").
 */
export function agyModelOf(model: string, known: string[]): { model: string; effort: string | null } | null {
  const slug = model.trim().toLowerCase().replace(/[()]/g, '').replace(/[\s.]+/g, '-')
  if (known.includes(slug)) return { model: slug, effort: null }
  const m = slug.match(/^(.*)-(low|medium|high|xhigh|max)$/)
  return m && known.includes(m[1]) ? { model: m[1], effort: m[2] } : null
}

/** Whether a permission request only reads a path inside one of `roots`. */
export function readsInside(call: Obj, roots: string[]): boolean {
  const paths = list(call.locations).map((l) => str(l.path))
  return (
    call.kind === 'read' && str(call.name) === 'read_file' && paths.length > 0 &&
    paths.every((p) => isAbsolute(p) && !p.split(sep).includes('..') && roots.some((r) => p === r || p.startsWith(r + sep)))
  )
}

/** The card for a permission request. The rows after "Yes" follow `SESSION` and `DENY`. */
export function agyPermission(id: string, call: Obj, sub: boolean): ClaudePrompt {
  const { tool, args } = toolCall(str(call.name), obj(call.args ?? call.rawInput))
  const command = tool === 'Bash' ? str(args.command) : ''
  const what = tool === 'call_mcp_tool' ? `${str(args.ServerName)}: ${str(args.ToolName)}` : summary(tool, args) || str(call.title)
  const file = str(args.file_path)
  return {
    id,
    kind: 'permission',
    tool,
    title: command ? 'Bash command' : tool === 'call_mcp_tool' ? 'MCP tool' : file ? `${tool} file` : tool,
    body: command ? [str(args.description), command].filter(Boolean) : [file || what].filter(Boolean),
    question: 'Do you want to proceed?',
    from: sub ? 'a subagent' : null,
    call: command ? { description: str(args.description) || null, command, agent: null } : null,
    choices: [
      { label: 'Yes', n: '1' },
      { label: "Yes, and don't ask again for exactly this in this session", n: '2' },
      { label: 'No', n: '3' },
      { label: 'Type what Antigravity should do instead', other: true }
    ],
    multi: false
  }
}
const SESSION = 1

async function imageBlocks(paths: string[]): Promise<Obj[]> {
  let total = 0
  return Promise.all(
    paths.map(async (path) => {
      const mimeType = IMAGE_TYPE[extname(path).toLowerCase()]
      if (!isAbsolute(path) || !mimeType) throw new Error('Antigravity accepts PNG, JPEG, GIF and WebP pictures.')
      total += (await stat(path)).size
      if (total > MAX_IMAGE_BYTES) throw new Error('Antigravity accepts up to 15 MB of pictures per message.')
      return { type: 'image', mimeType, data: (await readFile(path)).toString('base64') }
    })
  )
}

export interface AgyConnect {
  command: string
  args: string[]
  mcpServers: { name: string; command: string; args: string[]; env: { name: string; value: string }[] }[]
  /** The conversation to go on with. */
  resumeId: string | null
  /** Set before the first prompt: agy starts and resumes on its global default. */
  model: string | null
  effort: string | null
  mode: string | null
  /** agy was started with --dangerously-skip-permissions, which no mode takes back. */
  bypass: boolean
  /** Folders and files agy may read without a question, also where it counts a file as sensitive. */
  readable: string[]
  /** Rules added to agy's own system prompt. */
  rules: string | null
  first: string | null
}

type Ask =
  | { kind: 'permission'; prompt: ClaudePrompt; key: string; answer: (optionId: string | null) => void; allow: string; deny: string }
  | { kind: 'question'; prompt: ClaudePrompt; questions: AskQuestionItem[]; step: number; selected: Set<number>; answers: string[] }

export function connectAgy(s: Session, env: Record<string, string>, notify: Notify, o: AgyConnect): SessionProcess {
  const io = new EventEmitter()
  const child = spawn(o.command, ['acp', ...o.args], { cwd: s.dir, env })
  let closed = false
  let sessionId = ''
  let seq = 0
  const waiting = new Map<number, (error: Error | null, result: Obj) => void>()
  const asks: Ask[] = []
  /** Requests the user allowed for the rest of the session. */
  const always = new Set<string>()
  /** Prompts on the way. agy takes one sent mid-turn into the turn and ends the earlier call. */
  let turns = 0
  /** A question agy asked: it ends the turn, and the next prompt is the answer. */
  let question: { id: string; questions: AskQuestionItem[] } | null = null
  let options: Obj[] = []
  let live: NonNullable<Session['live']> = s.live ?? { model: '', modelName: '', effort: null, context: 0, window: 0 }

  const show = (text: string): void => void (text && io.emit('data', text))
  const fail = (error: unknown): void => {
    if (closed) return
    const text = error instanceof Error ? error.message : String(error)
    notify.notice?.(text)
    show(`${text}\n`)
  }

  const write = (m: Obj): void => {
    if (!closed && child.stdin.writable) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
  }
  const request = (method: string, params: Obj, ms: number | null = ASK_MS): Promise<Obj> =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new Error('session is not running'))
      const id = ++seq
      const timer = ms ? setTimeout(() => waiting.get(id)?.(new Error(`Antigravity did not answer ${method}.`), {}), ms) : undefined
      waiting.set(id, (error, result) => {
        clearTimeout(timer)
        waiting.delete(id)
        if (error) reject(error)
        else resolve(result)
      })
      write({ id, method, params })
    })

  // ---- Model, effort, mode -----------------------------------------------------------------------------------
  const option = (id: string): Obj => options.find((x) => x.id === id) ?? {}
  const values = (id: string): string[] => list(option(id).options).map((x) => str(x.value))
  const pushLive = (): void => {
    const model = str(option('model').currentValue)
    const effort = str(option('thought_level').currentValue)
    if (model) {
      const name = str(list(option('model').options).find((x) => x.value === model)?.name) || model
      live = { ...live, model: effort ? `${model}-${effort}` : model, modelName: name, effort: effort || null }
    }
    notify.live?.({ ...live })
    const mode = str(option('mode').currentValue)
    if (o.bypass) notify.claudeMode?.('bypass permissions')
    else if (mode) notify.claudeMode?.(UI_MODE[mode] ?? mode)
  }
  const setOption = async (configId: string, value: string): Promise<void> => {
    const r = await request('session/set_config_option', { sessionId, configId, value })
    if (Array.isArray(r.configOptions)) options = list(r.configOptions)
    pushLive()
  }
  const setModel = async (model: string | null, effort: string | null): Promise<void> => {
    const m = model ? agyModelOf(model, values('model')) : null
    if (model && !m) throw new Error(`Antigravity has no model "${model}"`)
    if (m && m.model !== option('model').currentValue) await setOption('model', m.model)
    // The levels belong to the model, so they are read after the switch.
    const level = m?.effort ?? effort
    if (level && level !== option('thought_level').currentValue && values('thought_level').includes(level)) await setOption('thought_level', level)
  }

  // ---- Permissions and questions -----------------------------------------------------------------------------
  const publish = (): void => notify.claudePrompt?.(asks[0]?.prompt ?? null)
  const drop = (ask: Ask): void => {
    const i = asks.indexOf(ask)
    if (i >= 0) asks.splice(i, 1)
    publish()
  }
  const permission = (id: unknown, params: Obj): void => {
    const call = obj(params.toolCall)
    const offered = list(params.options)
    const pick = (kind: string): string => str(offered.find((x) => x.kind === kind)?.optionId)
    const allow = pick('allow_once')
    const answer = (optionId: string | null): void =>
      write({ id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } })
    const key = JSON.stringify([call.name, call.args ?? call.rawInput])
    if (allow && (always.has(key) || readsInside(call, o.readable))) return answer(allow)
    // A subagent's call carries its conversation id in front of the call's own.
    const sub = str(call.toolCallId).includes(':')
    asks.push({ kind: 'permission', prompt: agyPermission(randomUUID().slice(0, 12), call, sub), key, answer, allow, deny: pick('reject_once') })
    publish()
  }
  const askQuestion = (): void => {
    if (!question) return
    const { questions } = question
    question = null
    const selected = new Set<number>()
    asks.push({ kind: 'question', prompt: buildQuestionPrompt(randomUUID().slice(0, 12), questions, 0, selected), questions, step: 0, selected, answers: [] })
    publish()
  }
  /** Open cards go when the turn they belong to is stopped. */
  const dropAsks = (): void => {
    question = null
    if (!asks.length) return
    for (const a of asks.splice(0)) if (a.kind === 'permission') a.answer(null)
    publish()
  }

  const answerPrompt = (id: string, reply: ClaudePromptAnswer): boolean => {
    const ask = asks[0]
    if (!ask || ask.prompt.id !== id) return false
    if (ask.kind === 'permission') {
      if (reply.kind !== 'cancel' && reply.kind !== 'pick') return false
      const yes = reply.kind === 'pick' && reply.index <= SESSION
      if (yes && reply.index === SESSION) always.add(ask.key)
      ask.answer((yes ? ask.allow : ask.deny) || null)
      drop(ask)
      // A refusal ends agy's turn, so what to do instead goes in as the next message.
      const instead = reply.kind === 'pick' ? reply.text?.trim() : ''
      if (instead) submit(instead)
      return true
    }
    if (reply.kind === 'cancel') {
      drop(ask)
      return true
    }
    const q = ask.questions[ask.step]
    const refresh = (): void => {
      ask.prompt = buildQuestionPrompt(ask.prompt.id, ask.questions, ask.step, ask.selected)
      publish()
    }
    if (reply.kind === 'toggle') {
      if (!q.multiSelect || !q.options[reply.index]) return false
      if (!ask.selected.delete(reply.index)) ask.selected.add(reply.index)
      refresh()
      return true
    }
    const own = reply.text?.trim()
    const picked = reply.kind === 'submit' ? [...ask.selected].sort((a, b) => a - b).map((i) => q.options[i].label) : [q.options[reply.index]?.label]
    const said = [...picked, own].filter(Boolean).join(', ')
    if (!said) return false
    ask.answers.push(said)
    if (++ask.step < ask.questions.length) {
      ask.selected.clear()
      refresh()
      return true
    }
    drop(ask)
    submit(ask.questions.length > 1 ? ask.questions.map((x, i) => `${x.question}: ${ask.answers[i]}`).join('\n') : said)
    return true
  }

  // ---- Messages from agy -------------------------------------------------------------------------------------
  /** What agy said since the last prompt call ended. */
  let said = ''
  const update = (u: Obj): void => {
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = str(obj(u.content).text)
        said += text
        show(text)
        break
      }
      case 'tool_call':
      case 'tool_call_update':
        if (u.sessionUpdate === 'tool_call') show(`\n[${str(u.title) || str(u.name)}]\n`)
        if (u.name !== 'ask_question' || str(u.toolCallId).includes(':')) break
        if (u.status === 'completed' || u.status === 'failed') {
          if (question?.id === u.toolCallId) question = null
        } else {
          const questions = parseAskQuestions(toolCall('ask_question', obj(u.args ?? u.rawInput)).args)
          if (questions.length) question = { id: str(u.toolCallId), questions }
        }
        break
      case 'config_option_update':
        if (Array.isArray(u.configOptions)) options = list(u.configOptions)
        pushLive()
        break
      case 'usage_update':
        live = { ...live, context: Math.round(Number(u.used ?? 0) / 1000) * 1000, window: Number(u.size ?? 0) }
        notify.live?.({ ...live })
        break
    }
  }
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    let m: Obj
    try {
      m = obj(JSON.parse(line))
    } catch {
      return
    }
    if (typeof m.method === 'string') {
      const params = obj(m.params)
      if (m.method === 'session/request_permission') permission(m.id, params)
      else if (m.id !== undefined) write({ id: m.id, error: { code: -32601, message: 'Method not found' } })
      else if (m.method === 'session/update' && (!sessionId || params.sessionId === sessionId)) update(obj(params.update))
      return
    }
    const error = m.error ? new Error(str(obj(obj(m.error).data).message) || str(obj(m.error).message) || 'Antigravity reported an error.') : null
    waiting.get(Number(m.id))?.(error, obj(m.result))
  })
  child.stderr.setEncoding('utf8').on('data', show)
  child.stdin.on('error', () => {})

  let exited = false
  const exit = (exitCode: number, signal?: number): void => {
    if (exited) return
    exited = true
    closed = true
    asks.length = 0
    publish()
    for (const done of [...waiting.values()]) done(new Error('Antigravity has stopped.'), {})
    io.emit('exit', { exitCode, signal })
  }
  child.on('error', (e) => {
    show(`${e.message}\n`)
    exit(1)
  })
  child.on('close', (code) => exit(code ?? 1))

  // ---- Start and prompts -------------------------------------------------------------------------------------
  const startup = (async (): Promise<void> => {
    await request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } })
    const where = {
      cwd: s.dir,
      mcpServers: o.mcpServers,
      ...(o.rules ? { _meta: { antigravity: { systemPrompt: { append: o.rules } } } } : {})
    }
    const r = o.resumeId ? await request('session/resume', { sessionId: o.resumeId, ...where }) : await request('session/new', where)
    sessionId = o.resumeId ?? str(r.sessionId)
    if (!sessionId) throw new Error('Antigravity started no session.')
    notify.thread(sessionId)
    if (Array.isArray(r.configOptions)) options = list(r.configOptions)
    // A model that is gone must not keep the session from starting.
    await setModel(o.model, o.effort).catch(fail)
    const mode = agyModeOf(o.mode)
    if (mode && mode !== option('mode').currentValue) await setOption('mode', mode).catch(fail)
    pushLive()
  })()
  startup.catch((error) => {
    if (closed) return
    show(`${error instanceof Error ? error.message : String(error)}\n`)
    child.kill('SIGTERM')
    exit(1)
  })

  async function prompt(text: string, images: string[] = []): Promise<void> {
    const blocks = [...(await imageBlocks(images)), ...(text.trim() ? [{ type: 'text', text }] : [])]
    if (!blocks.length) return
    await startup
    if (closed) throw new Error('session is not running')
    // A message answers the question agy asked last, so its card goes.
    const open = asks.find((a) => a.kind === 'question')
    if (open) drop(open)
    question = null
    if (!turns) said = ''
    turns++
    notify.notice?.(null)
    notify.state('working')
    void request('session/prompt', { sessionId, prompt: blocks }, null)
      .then((r) => {
        // No model ran, so the transcript has nothing: a used-up quota, or what a command like /usage printed.
        if (!r.usage && turns === 1 && said.trim()) notify.notice?.(said.trim())
      })
      .catch(fail)
      .finally(() => {
        if (--turns > 0 || closed) return
        askQuestion()
        notify.state('idle')
      })
  }
  const submit = (text: string, images: string[] = []): void => void prompt(text, images).catch(fail)
  if (o.first) submit(o.first)

  return {
    onData: (listener) => io.on('data', listener),
    onExit: (listener) => io.on('exit', listener),
    submit,
    sendMessage: (text, images) => prompt(text, images),
    interrupt() {
      if (closed || !sessionId) return
      dropAsks()
      if (turns) write({ method: 'session/cancel', params: { sessionId } })
    },
    compact() {
      if (closed || turns) return false
      submit('/compact')
      return true
    },
    answerClaudePrompt: answerPrompt,
    async setModel(model, effort) {
      await startup
      await setModel(model, effort)
    },
    async setMode(mode) {
      await startup
      const m = agyModeOf(mode)
      if (o.bypass) throw new Error('this session was started without permission checks')
      if (!m) throw new Error(`unsupported permission mode: ${mode}`)
      await setOption('mode', m)
      return UI_MODE[m]
    },
    kill() {
      if (closed) return
      dropAsks()
      if (turns && sessionId) write({ method: 'session/cancel', params: { sessionId } })
      closed = true
      child.stdin.end()
      const t = setTimeout(() => child.kill('SIGKILL'), KILL_MS)
      child.once('close', () => clearTimeout(t))
    }
  }
}
