// OMP's subagents (its `task` tool) as the transcript rows LARP already draws agent cards from, and each
// subagent's own session file as a conversation. OMP reports them over the RPC pipe once LARP subscribes
// (`set_subagent_subscription`); frames as OMP 19.7 sends them.
import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { activity } from '../shared/tool-phrases.mts'
import type { Session, TranscriptItem } from '../shared/protocol.ts'
import { object, string, type RpcFrame } from './omp-rpc.mts'
import { STATE } from './state.mts'
import { summary, type LineParser } from './transcript.mts'

type AgentItem = Extract<TranscriptItem, { k: 'agent' }>

/** OMP's tool names as the names LARP's tool rows and phrases use. */
const KINDS: Record<string, string> = { bash: 'Bash', read: 'Read', write: 'Write', edit: 'Edit', apply_patch: 'Edit', grep: 'Grep', find: 'Glob', web_search: 'WebSearch', task: 'Agent' }
const kindOf = (tool: string): string => KINDS[tool] ?? tool
const ENDED = new Set(['completed', 'failed', 'aborted', 'cancelled', 'error'])
const short = (value: unknown, length: number): string => string(value).trim().replace(/\s+/g, ' ').slice(0, length)
const toolUseId = (id: string): string => `omp-agent-tool:${id}`

/** Where a session's subagents keep their session files, by subagent id: OMP names the path, LARP only reads it. */
const FILES = (s: Session): string => join(STATE, `${s.id}.omp-agents.json`)
export const ompAgentFiles = FILES

function readFiles(s: Session): Record<string, string> {
  try {
    const files = object(JSON.parse(readFileSync(FILES(s), 'utf8')))
    return Object.fromEntries(Object.entries(files ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return {}
  }
}

/** One subagent's session file, when OMP reported one for this session. */
export function ompAgentFile(s: Session, agentId: string): string | null {
  const files = readFiles(s)
  const file = Object.hasOwn(files, agentId) ? files[agentId] : null
  return file && isAbsolute(file) && file.endsWith('.jsonl') ? file : null
}

/** The last thing a subagent did, in words. A tool it is calling now comes before the ones it finished. */
function lastOf(progress: Record<string, unknown> | null): string | null {
  const streaming = object(progress?.streaming)
  if (streaming?.kind === 'call' && string(streaming.tool)) return activity(kindOf(string(streaming.tool)), {}, true)
  const tools = (Array.isArray(progress?.recentTools) ? progress.recentTools : []).map(object).filter((tool) => tool !== null)
  const latest = tools.reduce<Record<string, unknown> | null>((best, tool) => !best || Number(tool.endMs) > Number(best.endMs) ? tool : best, null)
  if (!latest) return null
  const key = string(latest.argsKey)
  return activity(kindOf(string(latest.tool)), key ? { [key]: latest.args, ...(key === 'path' ? { file_path: latest.args } : {}) } : {})
}

export class OmpSubagents {
  private readonly session: Session
  private readonly rows = new Map<string, AgentItem>()
  private readonly files: Record<string, string>

  constructor(session: Session) {
    this.session = session
    this.files = readFiles(session)
  }

  running(): number {
    return [...this.rows.values()].filter((row) => !row.finished).length
  }

  /** A `subagent_lifecycle` or `subagent_progress` frame as transcript rows; nothing when the card stays as it is. */
  frame(frame: RpcFrame, at: string): TranscriptItem[] {
    const payload = object(frame.payload)
    const progress = object(payload?.progress)
    const id = string(payload?.id) || string(progress?.id)
    if (!payload || !id) return []
    this.remember(id, string(payload.sessionFile))
    const previous = this.rows.get(id)
    const status = frame.type === 'subagent_lifecycle' ? string(payload.status) : string(progress?.status)
    const finished = ENDED.has(status) || (status === '' && !!previous?.finished)
    const stopped = status === 'aborted' || status === 'cancelled' || (status === '' && !!previous?.stopped)
    const assignment = short(payload.assignment ?? progress?.assignment, 100)
    const description = assignment ? `${id}: ${assignment}` : previous?.description ?? id
    const model = string(progress?.resolvedModelIdentity).split('/').pop() || previous?.model || null
    const tools = typeof progress?.toolCount === 'number' ? progress.toolCount : previous?.tools ?? 0
    const last = lastOf(progress) ?? previous?.last ?? (finished ? null : 'Working…')
    if (previous && finished === previous.finished && stopped === !!previous.stopped && description === previous.description
      && model === previous.model && tools === previous.tools && last === previous.last) return []
    // A subagent OMP revived (a later `write agent://<id>`) is the same card, at work again.
    const startedAt = previous && !(previous.finished && !finished) ? previous.startedAt : at
    const row: AgentItem = {
      k: 'agent', id: `agent:${id}`, at, agentId: id, toolUseId: toolUseId(id),
      type: string(payload.agent) === 'task' || !string(payload.agent) ? previous?.type ?? 'Oh My Pi' : string(payload.agent),
      model, description, parent: null, background: payload.detached === true, finished, stopped,
      tools, last, startedAt, lastAt: at
    }
    this.rows.set(id, row)
    const out: TranscriptItem[] = []
    // OMP's one `task` call can start several subagents, and a card hangs on one tool call: each gets its own.
    if (!previous) out.push({ k: 'tool', id: row.toolUseId, at, name: 'Agent', tool: 'Agent', summary: description, args: { description, subagent_type: row.type } })
    out.push(row)
    if (finished && !previous?.finished) {
      const output = (Array.isArray(progress?.recentOutput) ? progress.recentOutput : []).filter((line) => typeof line === 'string').reverse().join('\n')
      out.push({ k: 'result', id: row.toolUseId, at, ok: status === 'completed' || stopped, text: output.slice(-4000) })
    }
    return out
  }

  /** OMP is gone, and its subagents with it: the cards still at work end as stopped. */
  stop(at: string): TranscriptItem[] {
    return [...this.rows.values()].filter((row) => !row.finished).flatMap((previous) => {
      const row: AgentItem = { ...previous, at, finished: true, stopped: true, lastAt: at }
      this.rows.set(row.agentId, row)
      return [row, { k: 'result' as const, id: row.toolUseId, at, ok: true, text: '' }]
    })
  }

  private remember(id: string, file: string): void {
    if (!file || this.files[id] === file) return
    this.files[id] = file
    try {
      writeFileSync(FILES(this.session), JSON.stringify(this.files), { mode: 0o600 })
    } catch {
      // The card works without the file; only the subagent's own conversation stays empty.
    }
  }
}

/** Cards a previous OMP process left at work (the daemon stopped first): rows that end them. */
export function staleOmpAgents(items: TranscriptItem[], at: string): TranscriptItem[] {
  const latest = new Map<string, AgentItem>()
  for (const item of items) if (item.k === 'agent' && item.toolUseId === toolUseId(item.agentId)) latest.set(item.agentId, item)
  return [...latest.values()].filter((row) => !row.finished).flatMap((row) => [
    { ...row, at, finished: true, stopped: true, lastAt: at },
    { k: 'result' as const, id: row.toolUseId, at, ok: true, text: '' }
  ])
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  return (Array.isArray(content) ? content : []).map(object).flatMap((block) => block?.type === 'text' ? [string(block.text)] : []).join('\n')
}

/** A subagent's own session file (OMP's session format) as transcript items. */
export function ompSubagentParser(): LineParser {
  let users = 0
  return (line) => {
    let entry: Record<string, unknown> | null
    try {
      entry = object(JSON.parse(line))
    } catch {
      return []
    }
    const message = object(entry?.message)
    if (entry?.type !== 'message' || !message) return []
    const id = string(entry.id)
    const at = string(entry.timestamp)
    if (!id || !at) return []
    if (message.role === 'user') {
      const text = textOf(message.content)
      // The first message is its task; a later one came from the session's own agent (`write agent://<id>`).
      return text.trim() ? [{ k: 'user', id, at, text, ...(users++ > 0 ? { from: 'lead' as const } : {}) }] : []
    }
    if (message.role === 'toolResult') {
      const call = string(message.toolCallId)
      return call ? [{ k: 'result', id: call, at, ok: message.isError !== true, text: textOf(message.content).slice(-32_000) }] : []
    }
    if (message.role !== 'assistant') return []
    const out: TranscriptItem[] = []
    const model = string(message.model)
    const text = textOf(message.content)
    if (text.trim()) out.push({ k: 'assistant', id, at, text, ...(model ? { model } : {}) })
    for (const block of (Array.isArray(message.content) ? message.content : []).map(object)) {
      const call = string(block?.id)
      const tool = string(block?.name)
      if (block?.type !== 'toolCall' || !call || !tool) continue
      const kind = kindOf(tool)
      const args = { ...object(block.arguments) }
      if (typeof args.path === 'string' && ['Read', 'Write', 'Edit'].includes(kind)) args.file_path ??= args.path
      out.push({ k: 'tool', id: call, at, name: kind, tool: kind, summary: summary(kind, args), args })
    }
    return out
  }
}
