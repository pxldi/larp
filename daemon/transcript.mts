// Follow a Claude Code transcript (JSONL, appended live by the CLI) and turn it into simple items.
import { createReadStream, existsSync, statSync, watch, type FSWatcher } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { blockedCategory } from '../shared/blocked.mts'
import { advisorResult } from '../shared/advisor.mts'
import type { TranscriptItem } from '../shared/protocol.ts'

/** The folder name Claude Code files a project's transcripts under: every character that is not a letter or a digit
 *  becomes `-` (so `homeplant_watering` is stored as `homeplant-watering`). */
export const projectDirName = (dir: string): string => dir.replace(/[^a-zA-Z0-9]/g, '-')

/** `configDir`: the session's Claude config dir (CLAUDE_CONFIG_DIR); null or missing for ~/.claude. */
export function transcriptPath(dir: string, id: string, configDir?: string | null): string {
  return join(configDir ?? join(homedir(), '.claude'), 'projects', projectDirName(dir), `${id}.jsonl`)
}

const MAX_RESULT = 8000
const MAX_FIELD = 20000

/** Tool arguments with long strings cut, so diffs and commands render without flooding the socket. */
export function slim(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return v.length > MAX_FIELD ? `${v.slice(0, MAX_FIELD)}\n…` : v
  if (Array.isArray(v)) return depth > 3 ? `[${v.length} items]` : v.slice(0, 200).map((x) => slim(x, depth + 1))
  if (v && typeof v === 'object')
    return depth > 3 ? '{…}' : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, slim(x, depth + 1)]))
  return v
}

type Block = {
  type: string
  text?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
  source?: { type?: string; media_type?: string; data?: string }
}
type Usage = { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; output_tokens?: number }
type Rec = {
  type?: string
  subtype?: string
  content?: unknown
  durationMs?: number
  url?: string
  totalCostUSD?: number
  uuid?: string
  timestamp?: string
  isSidechain?: boolean
  /** The model behind the advisor, on records written while it is on (shared/advisor.mts). */
  advisorModel?: string
  isMeta?: boolean
  /** Where a message came from: `coordinator` is the session's Claude writing to a subagent (SendMessage). */
  origin?: { kind?: string } | null
  /** The summary Claude Code goes on from after it compacted the conversation (a user record). */
  isCompactSummary?: boolean
  /** Claude Code's structured tool result, next to the text the model saw. */
  toolUseResult?: unknown
  /** Why a call did not run: `automode-blocked` when auto mode blocked it (shared/blocked.mts). */
  toolDenialKind?: string
  permissionDecision?: { classifierCategory?: string } | null
  /** What an `attachment` record carries; a `queued_command` is a message handed over in the middle of a turn. */
  attachment?: {
    type?: string
    prompt?: string | Block[]
    commandMode?: string
    origin?: { kind?: string } | null
    isMeta?: boolean
  }
  /** A `queue-operation` record's step: enqueue, dequeue, remove, popAll. Its `content` is the message. */
  operation?: string
  message?: { content?: string | Block[]; model?: string; usage?: Usage; id?: string }
}

/** Images up to this size travel inline as data URLs; bigger ones are left out. */
const MAX_IMAGE = 12_000_000

function image(b: Block): string | null {
  const src = b.source
  if (b.type !== 'image' || src?.type !== 'base64' || !src.data || src.data.length > MAX_IMAGE) return null
  return `data:${src.media_type ?? 'image/png'};base64,${src.data}`
}

export const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}\n…` : s)

/** One line that says what a tool call does. */
export function summary(name: string, input: Record<string, unknown>): string {
  const s = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  const short = (p: string): string => p.replace(homedir(), '~')
  switch (name) {
    case 'Bash':
      return s('description') || s('command')
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return short(s('file_path') || s('notebook_path'))
    case 'Grep':
    case 'Glob':
      return s('pattern') + (s('path') ? `  in ${short(s('path'))}` : '')
    case 'WebFetch':
      return s('url')
    case 'WebSearch':
      return s('query')
    case 'Task':
    case 'Agent':
      return s('description') || s('prompt').slice(0, 120)
    case 'Skill':
      return s('skill') + (s('args') ? ` ${s('args')}` : '')
    default: {
      for (const k of ['issueIdOrKey', 'jql', 'query', 'cql', 'title', 'pageId', 'url', 'path', 'name', 'text'])
        if (s(k)) return s(k).slice(0, 160)
      const first = Object.values(input).find((v) => typeof v === 'string') as string | undefined
      return first ? first.slice(0, 160) : ''
    }
  }
}

function toolName(name: string): string {
  // mcp__claude_ai_Atlassian_MCP__getJiraIssue -> Atlassian · getJiraIssue
  const m = name.match(/^mcp__(?:claude_ai_)?(.+?)(?:_MCP)?__(.+)$/)
  return m ? `${m[1].replace(/_/g, ' ')} · ${m[2]}` : name
}

function resultText(c: unknown): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c))
    return c
      .map((b: Block) => (b.type === 'text' ? (b.text ?? '') : b.type === 'tool_reference' ? `→ ${(b as { tool_name?: string }).tool_name}` : b.type === 'image' ? '' : `[${b.type}]`))
      .join('\n')
  return ''
}

/** Claude Code wraps a pasted block of lines in these tags; the text inside is what was pasted. */
const unpaste = (s: string): string =>
  s.replace(/<pasted_content id="[^"]*">\n?([\s\S]*?)\n?<\/pasted_content id="[^"]*">/g, '$1')

/** What a typed prompt looked like: slash commands come wrapped in tags. */
function userText(s: string): string | null {
  const cmd = s.match(/<command-name>([^<]*)<\/command-name>/)
  if (cmd) {
    const args = s.match(/<command-args>([^<]*)<\/command-args>/)?.[1] ?? ''
    return `${cmd[1]}${args ? ` ${args}` : ''}`
  }
  if (/^<(local-command-stdout|local-command-caveat|system-reminder|bash-input|bash-stdout)/.test(s.trim())) return null
  return unpaste(s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')).trim() || null
}

/** "… (turn off recaps in /config)" is Claude Code talking to the terminal user, not part of the recap. */
const recapText = (t: string): string => t.replace(/\s*\(turn off recaps in \/config\)\s*$/i, '').trim()

/** How Claude Code opens the summary after a compaction: a fallback for a record without isCompactSummary. */
const COMPACT_START = /^This session is being continued from a previous conversation\b/

/** The summary a compaction left, without Claude Code's opening line; null for any other record. */
function compactSummary(r: Rec): string | null {
  if (r.type !== 'user') return null
  const c = r.message?.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n') : ''
  if (!r.isCompactSummary && !COMPACT_START.test(text.trimStart())) return null
  return text
    .trimStart()
    .replace(/^This session is being continued[^\n]*\n+(Summary:[ \t]*\n)?/, '')
    .trim()
}

/** System records worth showing: turn time, recap, Remote Control link, cost. */
function system(r: Rec): TranscriptItem[] {
  const id = r.uuid ?? ''
  const at = r.timestamp ?? ''
  if (r.type === 'cost-state' && typeof r.totalCostUSD === 'number')
    return [{ k: 'cost', id: 'cost', at, usd: r.totalCostUSD }]
  if (r.type !== 'system' || r.isSidechain) return []
  if (r.subtype === 'turn_duration' && typeof r.durationMs === 'number') return [{ k: 'turn', id, at, ms: r.durationMs }]
  if (r.subtype === 'away_summary' && typeof r.content === 'string' && r.content.trim())
    return [{ k: 'recap', id, at, text: recapText(r.content) }]
  if (r.subtype === 'bridge_status' && typeof r.url === 'string' && /^https:\/\//.test(r.url))
    return [{ k: 'remote', id: 'remote', at, url: r.url }]
  return []
}

const QUEUE_OPS = new Set(['enqueue', 'dequeue', 'remove', 'popAll'])

/** A step of Claude Code's queue of messages typed while it works. */
function queueOp(r: Rec): TranscriptItem[] {
  const op = r.operation
  if (!op || !QUEUE_OPS.has(op)) return []
  const at = r.timestamp ?? ''
  const text = typeof r.content === 'string' ? unpaste(r.content) : undefined
  return [{ k: 'queue', id: `q:${at}:${op}`, at, op: op as 'enqueue' | 'dequeue' | 'remove' | 'popAll', ...(text != null ? { text } : {}) }]
}

/**
 * A message Claude Code handed over in the middle of a turn (a `queued_command` attachment): one I typed while it
 * worked, or a `<task-notification>` of a background task. Other kinds (reminders, peers, monitors) are not mine.
 * The record's time is when the message was typed; it comes after the tool result it was handed over with.
 */
function queuedCommand(r: Rec, opts: { sidechain?: boolean }): TranscriptItem[] {
  const a = r.attachment
  if (!a || a.type !== 'queued_command' || (r.isSidechain && !opts.sidechain)) return []
  const p = a.prompt
  const blocks = Array.isArray(p) ? p : []
  const raw = typeof p === 'string' ? p : blocks.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n')
  const id = r.uuid ?? ''
  const at = r.timestamp ?? ''
  // In a subagent's own file: a message the session's Claude sent it while it worked. Claude Code marks it meta.
  if (opts.sidechain && a.origin?.kind === 'coordinator') return raw.trim() ? [{ k: 'user', id, at, text: raw.trim(), queued: true, from: 'lead' }] : []
  if (a.isMeta) return []
  if (a.commandMode === 'task-notification' || raw.trimStart().startsWith('<task-notification>'))
    return raw.trim() ? [{ k: 'user', id, at, text: raw.trim(), queued: true }] : []
  if (a.origin?.kind !== 'human') return []
  const text = userText(raw) ?? ''
  const images = blocks.map(image).filter((x): x is string => !!x)
  if (!text && !images.length) return []
  return [{ k: 'user', id, at, text, queued: true, ...(images.length ? { images } : {}) }]
}

/** Claude Code's wrapper around a message that resumed a finished subagent: the message is the part in between. */
const LEAD_WRAP = /^The coordinator sent a message while you were working:\n([\s\S]*?)(?:\n\nAddress this before completing your current task\.)?\s*$/

/** A message the session's Claude sent a finished subagent, which resumed it: a `user` record marked meta. */
function leadMessage(r: Rec): TranscriptItem[] {
  const c = r.message?.content
  const raw = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n') : ''
  const text = (raw.match(LEAD_WRAP)?.[1] ?? raw).trim()
  return text ? [{ k: 'user', id: r.uuid ?? '', at: r.timestamp ?? '', text, from: 'lead' }] : []
}

export function parse(r: Rec, opts: { sidechain?: boolean } = {}): TranscriptItem[] {
  if (r.type === 'system' || r.type === 'cost-state') return system(r)
  if (r.type === 'queue-operation') return opts.sidechain ? [] : queueOp(r)
  if (r.type === 'attachment') return queuedCommand(r, opts)
  if (opts.sidechain && r.type === 'user' && r.isMeta && r.origin?.kind === 'coordinator') return leadMessage(r)
  // A subagent's own file is all sidechain; in the main transcript sidechain lines are someone else's.
  if ((r.type !== 'user' && r.type !== 'assistant') || (r.isSidechain && !opts.sidechain) || r.isMeta || !r.message) return []
  const at = r.timestamp ?? ''
  const base = r.uuid ?? ''
  // Claude Code writes it as my message, but nobody typed it: it must not start a turn or show as a prompt.
  const compacted = compactSummary(r)
  if (compacted != null) return [{ k: 'compact', id: base, at, text: compacted }]
  const c = r.message.content
  const model = r.message.model
  const u = r.message.usage
  // Everything the model saw for this call: how full the context window is now.
  const usage: TranscriptItem[] =
    r.type === 'assistant' && u && model && model !== '<synthetic>'
      ? [
          {
            k: 'usage',
            id: `${base}:usage`,
            at,
            model,
            context:
              (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0),
            parts: {
              cacheRead: u.cache_read_input_tokens ?? 0,
              cacheWrite: u.cache_creation_input_tokens ?? 0,
              input: u.input_tokens ?? 0,
              output: u.output_tokens ?? 0
            }
          }
        ]
      : []
  if (typeof c === 'string') {
    const t = r.type === 'user' ? userText(c) : c
    return t ? [{ k: r.type, id: base, at, text: t }, ...usage] : usage
  }
  const out: TranscriptItem[] = []
  const tur = r.toolUseResult as { task?: { id?: unknown }; backgroundTaskId?: unknown; status?: unknown; agentId?: unknown } | undefined
  const taskId = tur && typeof tur === 'object' && tur.task?.id != null ? String(tur.task.id) : undefined
  // A command or subagent that now runs in the background: Ctrl+B, run_in_background, or moved by Claude Code.
  const bg =
    tur && typeof tur === 'object'
      ? typeof tur.backgroundTaskId === 'string'
        ? tur.backgroundTaskId
        : tur.status === 'async_launched' && typeof tur.agentId === 'string'
          ? tur.agentId
          : undefined
      : undefined
  // A pasted image comes as an image block next to the prompt's text: it belongs to that prompt.
  const pasted = r.type === 'user' ? (c ?? []).map(image).filter((x): x is string => !!x) : []
  ;(c ?? []).forEach((b, i) => {
    if (b.type === 'text' && b.text?.trim()) {
      if (r.type === 'assistant') out.push({ k: 'assistant', id: `${base}:${i}`, at, text: b.text, model })
      else {
        const t = userText(b.text)
        if (t) out.push({ k: 'user', id: `${base}:${i}`, at, text: t })
      }
    } else if (b.type === 'tool_use' && b.id && b.name) {
      const input = b.input ?? {}
      out.push({
        k: 'tool',
        id: b.id,
        at,
        name: toolName(b.name),
        tool: b.name,
        summary: summary(b.name, input),
        args: slim(input) as Record<string, unknown>
      })
    } else if (b.type === 'server_tool_use' && b.name === 'advisor' && b.id) {
      out.push({ k: 'tool', id: b.id, at, name: 'advisor', tool: 'advisor', summary: '', args: r.advisorModel ? { model: r.advisorModel } : {} })
    } else if (b.type === 'advisor_tool_result' && b.tool_use_id) {
      out.push({ k: 'result', id: b.tool_use_id, at, ...advisorResult(b.content) })
    } else if (b.type === 'tool_result' && b.tool_use_id) {
      const imgs = Array.isArray(b.content) ? (b.content as Block[]).map(image).filter((x): x is string => !!x) : []
      const text = resultText(b.content)
      // The record's denial fields name its one result only; with several, the text alone tells.
      const one = c?.filter((x) => x.type === 'tool_result').length === 1
      const blocked = b.is_error ? blockedCategory(text, one ? r : undefined) : null
      out.push({
        k: 'result',
        id: b.tool_use_id,
        at,
        ok: !b.is_error,
        text: clip(text, MAX_RESULT),
        ...(blocked ? { blocked } : {}),
        ...(imgs.length ? { images: imgs } : {}),
        // toolUseResult belongs to the record, so it only names this result when the record has just one.
        ...(taskId && c?.filter((x) => x.type === 'tool_result').length === 1 ? { taskId } : {}),
        ...(bg && c?.filter((x) => x.type === 'tool_result').length === 1 ? { bg } : {})
      })
    }
  })
  if (pasted.length) {
    const first = out.find((x) => x.k === 'user')
    if (first?.k === 'user') first.images = pasted
    else out.unshift({ k: 'user', id: `${base}:img`, at, text: '', images: pasted })
  }
  return [...out, ...usage]
}

/** Markdown as one plain line: no code blocks, tables or markup. */
export function preview(md: string, max = 220): string {
  return md
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*\|/.test(l) && !/^\s*[-=]{3,}\s*$/.test(l))
    .filter((l) => l.trim())
    // A heading runs into the text after it: "Lighthouses · A lighthouse is …".
    .map((l) => (/^\s*#+\s/.test(l) ? `${l.replace(/^\s*#+\s+/, '')} ·` : l.replace(/^\s*([-*+]|\d+[.)]|>)\s+/, '')))
    .join(' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/**
 * The start of Claude's last answer, from the end of the transcript (cheap: reads only the tail). With `raw`, up to
 * that many characters of it as written (line breaks and all), for a helper's note.
 */
export async function lastReply(path: string, raw = 0): Promise<{ text: string; at: string; recap?: boolean } | null> {
  if (!existsSync(path)) return null
  const size = statSync(path).size
  const start = Math.max(0, size - 400_000)
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    const lines = buf.toString('utf8').split('\n')
    for (let i = lines.length - 1; i >= (start ? 1 : 0); i--) {
      if (lines[i].includes('"away_summary"')) {
        try {
          const r = JSON.parse(lines[i]) as Rec
          if (typeof r.content === 'string' && r.content.trim())
            return { text: raw ? r.content.slice(0, raw) : recapText(r.content).slice(0, 240), at: r.timestamp ?? '', recap: true }
        } catch {
          /* cut line */
        }
        continue
      }
      if (!lines[i].includes('"assistant"')) continue
      try {
        const r = JSON.parse(lines[i]) as Rec
        if (r.type !== 'assistant' || r.isSidechain || !Array.isArray(r.message?.content)) continue
        const t = r.message.content.findLast((b) => b.type === 'text' && b.text?.trim())?.text
        if (t) return { text: raw ? t.slice(0, raw) : preview(t), at: r.timestamp ?? '' }
      } catch {
        /* cut line */
      }
    }
    return null
  } finally {
    await fh.close()
  }
}

/** A whole file as complete JSONL lines from `from` on, and the offset after the last complete one. */
export async function readLines(path: string, from = 0): Promise<{ lines: string[]; next: number }> {
  if (!existsSync(path)) return { lines: [], next: from }
  const fh = await open(path, 'r')
  try {
    const size = (await fh.stat()).size
    if (size < from) from = 0 // rewritten
    const buf = Buffer.alloc(size - from)
    await fh.read(buf, 0, buf.length, from)
    const end = buf.lastIndexOf(0x0a) + 1
    return { lines: buf.subarray(0, end).toString('utf8').split('\n').filter((l) => l.trim()), next: from + end }
  } finally {
    await fh.close()
  }
}

/** Turns one transcript line into items. A parser may keep state from line to line (agy pairs results with calls). */
export type LineParser = (line: string) => TranscriptItem[]

/** Claude Code's lines: each one stands on its own. */
export const claudeParser =
  (opts: { sidechain?: boolean } = {}): LineParser =>
  (l) => {
    try {
      return parse(JSON.parse(l) as Rec, opts)
    } catch {
      return []
    }
  }

/** Every item of a transcript's complete lines. */
export function parseLines(lines: string[], parser: LineParser = claudeParser()): TranscriptItem[] {
  return lines.flatMap((l) => parser(l))
}

/** Read the transcript from the start and keep following it; `onItems` gets batches. */
export function follow(
  path: string,
  onItems: (items: TranscriptItem[]) => void,
  opts: {
    sidechain?: boolean
    /** Byte offset to start at (what came before is read already). */
    from?: number
    /** How lines become items (default: Claude Code's). */
    parser?: LineParser
  } = {}
): () => void {
  const parser = opts.parser ?? claudeParser(opts)
  let offset = opts.from ?? 0
  let rest = ''
  let reading = false
  let again = false
  let watcher: FSWatcher | null = null
  let stopped = false

  const read = (): void => {
    if (reading) {
      again = true
      return
    }
    if (!existsSync(path)) return
    const size = statSync(path).size
    if (size < offset) offset = 0 // rewritten
    if (size === offset) return
    reading = true
    const items: TranscriptItem[] = []
    createReadStream(path, { start: offset, end: size - 1, encoding: 'utf8' })
      .on('data', (chunk) => {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop() ?? ''
        for (const l of lines) {
          if (l.trim()) items.push(...parser(l))
        }
      })
      .on('end', () => {
        offset = size
        reading = false
        if (items.length && !stopped) onItems(items)
        if (again) {
          again = false
          read()
        }
      })
      .on('error', () => (reading = false))
  }

  const watchFile = (): void => {
    if (stopped || watcher || !existsSync(path)) return
    watcher = watch(path, () => read())
  }
  read()
  watchFile()
  // The file appears with the first prompt; and fs.watch can miss events, so also poll gently.
  const poll = setInterval(() => {
    watchFile()
    read()
  }, 1500)
  return () => {
    stopped = true
    clearInterval(poll)
    watcher?.close()
  }
}
