// Antigravity CLI's transcript as wusel's TranscriptItems. agy writes
// <data>/brain/<conversation id>/.system_generated/logs/transcript_full.jsonl, one row per finished step:
// USER_INPUT (the prompt, wrapped in tags), PLANNER_RESPONSE (text, thinking, tool_calls, token counts) and
// GENERIC rows, one per tool call of the response before them, in call order, without ids or tool names.
// So results are paired with calls by order, and ids are made from the step index. Tool calls get the names
// wusel's chat already draws (Bash, Read, Write, Edit, AskUserQuestion, Agent), so commands, diffs and subagent
// cards look the same. A subagent (invoke_subagent) gets a receipt row with its conversation id at once; its
// answer comes much later as a SYSTEM_MESSAGE row with sender=<its id>, and that is the call's result.
import { existsSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { TranscriptItem } from '../shared/protocol.ts'
import { clip, type LineParser, preview, slim, summary } from './transcript.mts'

export const agyTranscriptPath = (data: string, conversation: string): string =>
  join(data, 'brain', conversation, '.system_generated', 'logs', 'transcript_full.jsonl')

type Row = {
  step_index?: number
  source?: string
  type?: string
  status?: string
  error?: string
  created_at?: string
  content?: string
  model?: string
  input_tokens?: number
  cache_read_tokens?: number
  output_tokens?: number
  tool_calls?: { name?: string; args?: Record<string, unknown> }[]
}

const MAX_RESULT = 8000

/** What the user typed: the text inside <USER_REQUEST>, without the metadata agy adds around it. */
export function userText(content: string): string {
  const m = content.match(/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/)
  return (m ? m[1] : content.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/\1>/g, '')).trim()
}

/** A tool result without the "Created At / Completed At / Duration" lines agy puts first. */
const resultText = (content: string): string => content.replace(/^(?:(?:Created At|Completed At|Duration): .*\n?)+/, '').trim()

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** An agy tool call under the name and arguments wusel's chat knows. */
export function toolCall(name: string, a: Record<string, unknown>): { tool: string; args: Record<string, unknown> } {
  switch (name) {
    case 'run_command':
      return { tool: 'Bash', args: { command: str(a.CommandLine), description: str(a.toolSummary) } }
    case 'read_file':
      return { tool: 'Read', args: { file_path: str(a.Path) } }
    case 'write_file':
      return { tool: 'Write', args: { file_path: str(a.Path), content: str(a.Content) } }
    case 'edit_file':
      return { tool: 'Edit', args: { file_path: str(a.Path), old_string: str(a.Target), new_string: str(a.Replacement) } }
    case 'invoke_subagent':
      return {
        tool: 'Agent',
        args: { description: str(a.Role), subagent_type: str(a.TypeName) || 'subagent', prompt: str(a.Prompt), model: str(a.Model) }
      }
    case 'ask_question': {
      const qs = Array.isArray(a.questions) ? (a.questions as Record<string, unknown>[]) : []
      return {
        tool: 'AskUserQuestion',
        args: {
          questions: qs.map((q) => ({
            question: str(q?.question),
            options: (Array.isArray(q?.options) ? q.options : []).map((o) => ({ label: String(o) })),
            multiSelect: q?.is_multi_select === true
          }))
        }
      }
    }
    default:
      return { tool: name, args: a }
  }
}

/** "A1: Go" answers in the form the chat reads from AskUserQuestion results ("question"="answer"). */
function answers(call: Record<string, unknown>, text: string): string {
  const qs = (call.questions as { question: string }[] | undefined) ?? []
  const out = [...text.matchAll(/^A(\d+): (.*)$/gm)].map((m) => `"${qs[Number(m[1]) - 1]?.question ?? `Q${m[1]}`}"="${m[2].replace(/"/g, "'")}"`)
  return out.length ? `${out.join(' ')}\n${text}` : text
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isConversationId = (s: string): boolean => UUID.test(s)

/** A message one conversation sent another ("[Message] … sender=<id> … content=<text>"), as agy logs it. */
export function agyMessage(content: string): { sender: string; text: string } | null {
  const m = content.match(/\[Message\][^\n]*?\bsender=([0-9a-f-]{36})\b[^\n]*?\bcontent=([\s\S]*?)\s*(?:<\/SYSTEM_MESSAGE>|$)/)
  return m ? { sender: m[1], text: m[2].trim() } : null
}

export interface AgyParserOptions {
  /** A subagent's own transcript: the message its parent sent it is shown as the prompt. */
  sidechain?: boolean
  /** A subagent was started: its conversation id and the id of the call that started it. */
  onChild?: (child: string, callId: string, at: string) => void
}

/** A parser for one pass over one agy transcript: it remembers the calls still waiting for their results. */
export function agyParser(o: AgyParserOptions = {}): LineParser {
  let waiting: { id: string; tool: string; args: Record<string, unknown> }[] = []
  // Subagents started in this transcript: their conversation id -> the Agent call.
  const children = new Map<string, string>()
  return (line) => {
    let r: Row
    try {
      r = JSON.parse(line) as Row
    } catch {
      return []
    }
    const step = r.step_index ?? -1
    const id = `s${step}`
    const at = r.created_at ?? ''
    if (r.type === 'USER_INPUT') {
      // A new prompt: calls of an interrupted turn get no results any more.
      waiting = []
      const text = userText(r.content ?? '')
      return text ? [{ k: 'user', id, at, text }] : []
    }
    if (r.type === 'PLANNER_RESPONSE') {
      const out: TranscriptItem[] = []
      if (r.content?.trim()) out.push({ k: 'assistant', id, at, text: r.content, model: r.model })
      if (r.status === 'ERROR' && r.error) out.push({ k: 'assistant', id: `${id}:error`, at, text: `Error: ${r.error}`, model: r.model })
      ;(r.tool_calls ?? []).forEach((c, i) => {
        if (!c?.name) return
        const { tool, args } = toolCall(c.name, c.args ?? {})
        const callId = `${id}:${i}`
        waiting.push({ id: callId, tool, args })
        out.push({ k: 'tool', id: callId, at, name: tool, tool, summary: summary(tool, args), args: slim(args) as Record<string, unknown> })
      })
      if (r.model && r.input_tokens != null) {
        const input = r.input_tokens ?? 0
        const cacheRead = r.cache_read_tokens ?? 0
        const output = r.output_tokens ?? 0
        out.push({ k: 'usage', id: `${id}:usage`, at, model: r.model, context: input + cacheRead + output, parts: { cacheRead, cacheWrite: 0, input, output } })
      }
      return out
    }
    if (r.type === 'SYSTEM_MESSAGE') {
      const m = agyMessage(r.content ?? '')
      if (!m) return []
      const call = children.get(m.sender)
      if (call) return [{ k: 'result', id: call, at, ok: true, text: clip(m.text, MAX_RESULT) }]
      return o.sidechain && m.text ? [{ k: 'user', id, at, text: m.text }] : []
    }
    if (r.type === 'GENERIC' && r.source === 'MODEL') {
      const call = waiting.shift()
      if (!call) return []
      const ok = r.status !== 'ERROR'
      if (call.tool === 'Agent' && ok) {
        // The receipt, not the answer: the card keeps running until the subagent reports back.
        const child = (r.content ?? '').match(/"conversationId":\s*"([0-9a-f-]{36})"/)?.[1]
        if (child) {
          children.set(child, call.id)
          o.onChild?.(child, call.id, at)
          return []
        }
      }
      let text = resultText(r.content ?? '') || (r.error ?? '')
      if (call.tool === 'AskUserQuestion') text = answers(call.args, text)
      return [{ k: 'result', id: call.id, at, ok, text: clip(text, MAX_RESULT) }]
    }
    return []
  }
}

/** The start of the last answer, from the end of the transcript. `raw`: that many characters as written. */
export async function agyLastReply(path: string | null, raw = 0): Promise<{ text: string; at: string } | null> {
  if (!path || !existsSync(path)) return null
  const size = statSync(path).size
  const start = Math.max(0, size - 400_000)
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    const lines = buf.toString('utf8').split('\n')
    for (let i = lines.length - 1; i >= (start ? 1 : 0); i--) {
      if (!lines[i].includes('"PLANNER_RESPONSE"')) continue
      try {
        const r = JSON.parse(lines[i]) as Row
        const t = r.content?.trim()
        if (r.type === 'PLANNER_RESPONSE' && t) return { text: raw ? t.slice(0, raw) : preview(t), at: r.created_at ?? '' }
      } catch {
        /* cut line */
      }
    }
    return null
  } finally {
    await fh.close()
  }
}
