// Subagents of a session (Agent/Task tool): Claude Code writes each one's transcript to
// <project>/<session-id>/subagents/agent-<id>.jsonl, with agent-<id>.meta.json next to it (type, model,
// description, the tool call that started it, whether it finished). Followed here as compact `agent` items:
// what it is, what it does right now, how far it got.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentCalls } from '../shared/pending.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { activity } from '../shared/tool-phrases.mts'
import { parse, transcriptPath } from './transcript.mts'

type AgentItem = Extract<TranscriptItem, { k: 'agent' }>

interface Meta {
  agentType?: string
  description?: string
  toolUseId?: string
  model?: string
  requestShape?: string
  finished?: boolean
  /** Set on an agent another subagent started. */
  parentAgentId?: string
}

/**
 * How far a message of the agent may come after its meta was last written and still count as part of the run the
 * meta says finished. Claude Code writes the meta in the same second as the last message of a run.
 */
const RESUME_SLACK_MS = 5000

/**
 * Whether a meta's `finished` still holds. Claude Code keeps `finished: true` when a message resumes a finished
 * agent and writes the meta again only when that run ends, so messages well after the meta's last write mean it
 * works again.
 */
export function stillFinished(meta: Pick<Meta, 'finished'>, metaWritten: number, lastMessage: number | null): boolean {
  return !!meta.finished && (lastMessage == null || lastMessage <= metaWritten + RESUME_SLACK_MS)
}

/** What Claude Code writes into a subagent's transcript when it stops: TaskStop from any thread, Esc, a refused call. */
const INTERRUPT = /^\[Request interrupted by user/
/** Clock skew allowed between a notification and the agent's own last record. */
const NOTE_SLACK_MS = 2000

type Rec = { type?: string; isMeta?: boolean; timestamp?: string; message?: { content?: unknown } }

/**
 * Whether a record of a subagent's own transcript ends its run (an interrupt), goes on with it (any other message),
 * or says nothing about it (null). Claude Code sets no `finished` in the meta of an agent that was stopped, so the
 * interrupt is the only mark a stopped agent leaves in its own files. A later message means it was resumed.
 */
export function endsRun(r: Rec): boolean | null {
  if ((r.type !== 'user' && r.type !== 'assistant') || r.isMeta || !r.message) return null
  if (r.type === 'assistant') return false
  const c = r.message.content
  const blocks = Array.isArray(c) ? (c as { type?: string; text?: unknown }[]) : []
  const texts = typeof c === 'string' ? [c] : blocks.map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : ''))
  return texts.some((t) => INTERRUPT.test(t.trim()))
}

/** A `<task-notification>` in a raw transcript line: Claude Code puts the one for a subagent's own agent into that subagent's file. */
export function noteIn(line: string, r: Rec): { task: string | null; use: string | null; status: string | null; at: string } | null {
  if ((r.type !== 'user' && r.type !== 'attachment') || !r.timestamp || !line.includes('<task-notification>')) return null
  const task = line.match(/<task-id>([\w-]+)<\/task-id>/)?.[1] ?? null
  const use = line.match(/<tool-use-id>([\w-]+)<\/tool-use-id>/)?.[1] ?? null
  return task || use ? { task, use, status: line.match(/<status>(\w+)<\/status>/)?.[1] ?? null, at: r.timestamp } : null
}

/** What the end of a subagent's transcript says: whether it was stopped, and when its last message is from. */
async function tailOf(log: string, bytes = 64 * 1024): Promise<{ stopped: boolean; lastMessage: number | null }> {
  const size = statSync(log).size
  const from = Math.max(0, size - bytes)
  const fh = await open(log, 'r')
  const buf = Buffer.alloc(size - from)
  try {
    await fh.read(buf, 0, buf.length, from)
  } finally {
    await fh.close()
  }
  let stopped = false
  let lastMessage: number | null = null
  for (const l of buf.toString('utf8').split('\n')) {
    try {
      const r = JSON.parse(l) as Rec
      const ends = endsRun(r)
      if (ends == null) continue
      stopped = ends
      const t = Date.parse(r.timestamp ?? '')
      if (Number.isFinite(t)) lastMessage = t
    } catch {
      /* cut or partial line */
    }
  }
  return { stopped, lastMessage }
}

export function agentsDir(dir: string, id: string, configDir?: string | null): string {
  return join(transcriptPath(dir, id, configDir).replace(/\.jsonl$/, ''), 'subagents')
}

export function agentFile(dir: string, id: string, agentId: string, configDir?: string | null): string {
  return join(agentsDir(dir, id, configDir), `agent-${agentId.replace(/[^\w-]/g, '')}.jsonl`)
}

/** How many subagents of a session are still at work (unfinished and written to in the last 10 minutes). */
export async function runningAgents(dir: string, id: string, configDir?: string | null): Promise<number> {
  const d = agentsDir(dir, id, configDir)
  if (!existsSync(d)) return 0
  let n = 0
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.meta.json')) continue
    try {
      const meta = JSON.parse(await readFile(join(d, f), 'utf8')) as Meta
      const log = join(d, f.replace(/\.meta\.json$/, '.jsonl'))
      if (!existsSync(log)) continue
      if (meta.finished && statSync(log).mtimeMs <= statSync(join(d, f)).mtimeMs + RESUME_SLACK_MS) continue
      if (Date.now() - statSync(log).mtimeMs >= 600_000) continue
      const tail = await tailOf(log)
      if (!tail.stopped && !stillFinished(meta, statSync(join(d, f)).mtimeMs, tail.lastMessage)) n++
    } catch {
      /* being written */
    }
  }
  return n
}

interface Track {
  offset: number
  rest: string
  item: AgentItem
  /** The latest call, so its line can turn to the past tense once its result is in. */
  call: { id: string; tool: string; args: Record<string, unknown> } | null
  /** Its meta says it finished. */
  done: boolean
  /** When its meta was last written, and when its own last message is from: a later message means it was resumed. */
  metaAt: number
  msgAt: number | null
  /** Its own transcript ends with an interrupt. */
  interrupted: boolean
}

/** Follow all subagents of a session; `onItems` gets an `agent` item whenever one of them changes. */
export function followAgents(
  dir: string,
  id: string,
  onItems: (items: TranscriptItem[]) => void,
  configDir?: string | null
): () => void {
  const d = agentsDir(dir, id, configDir)
  const tracks = new Map<string, Track>()
  let busy = false
  let stopped = false

  /** Notifications read from any subagent's file, by task id and by tool use id: the latest one counts. */
  const notes = new Map<string, { status: string | null; at: string }>()

  const scan = async (): Promise<void> => {
    if (busy || stopped || !existsSync(d)) return
    busy = true
    const out: TranscriptItem[] = []
    const before = new Map<string, string>()
    try {
      for (const f of readdirSync(d)) {
        const m = f.match(/^agent-([\w-]+)\.meta\.json$/)
        if (!m) continue
        const agentId = m[1]
        let meta: Meta
        try {
          meta = JSON.parse(await readFile(join(d, f), 'utf8')) as Meta
        } catch {
          continue
        }
        let t = tracks.get(agentId)
        before.set(agentId, t ? JSON.stringify(t.item) : '')
        if (!t) {
          t = {
            offset: 0,
            rest: '',
            call: null,
            done: false,
            metaAt: 0,
            msgAt: null,
            interrupted: false,
            item: {
              k: 'agent',
              id: `agent:${agentId}`,
              at: '',
              agentId,
              toolUseId: meta.toolUseId ?? '',
              type: meta.agentType ?? 'agent',
              model: meta.model ?? null,
              description: meta.description ?? '',
              background: meta.requestShape === 'background',
              finished: !!meta.finished,
              parent: meta.parentAgentId ?? null,
              tools: 0,
              last: null,
              startedAt: null,
              lastAt: null
            }
          }
          tracks.set(agentId, t)
        }
        t.item.model = meta.model ?? t.item.model
        try {
          t.metaAt = statSync(join(d, f)).mtimeMs
        } catch {
          /* gone meanwhile */
        }
        // New lines of its transcript: count tool calls, remember the latest one and the time span.
        const log = join(d, `agent-${agentId}.jsonl`)
        const size = existsSync(log) ? statSync(log).size : 0
        if (size > t.offset) {
          const fh = await open(log, 'r')
          const buf = Buffer.alloc(size - t.offset)
          await fh.read(buf, 0, buf.length, t.offset)
          await fh.close()
          t.offset = size
          const lines = (t.rest + buf.toString('utf8')).split('\n')
          t.rest = lines.pop() ?? ''
          for (const l of lines) {
            if (!l.trim()) continue
            try {
              const r = JSON.parse(l) as Rec
              if (r.timestamp) {
                t.item.startedAt ??= r.timestamp
                t.item.lastAt = r.timestamp
              }
              const ends = endsRun(r)
              t.interrupted = ends ?? t.interrupted
              if (ends != null && r.timestamp) t.msgAt = Date.parse(r.timestamp)
              // An agent's own agents report back into its file, not into the session's.
              const n = noteIn(l, r)
              if (n) for (const k of [n.task, n.use]) if (k) notes.set(k, { status: n.status, at: n.at })
              for (const it of parse(r as never, { sidechain: true }))
                if (it.k === 'tool') {
                  t.item.tools++
                  t.call = { id: it.id, tool: it.tool, args: it.args }
                  t.item.last = activity(it.tool, it.args, true)
                } else if (it.k === 'result' && it.id === t.call?.id) t.item.last = activity(t.call.tool, t.call.args)
            } catch {
              /* partial line */
            }
          }
        }
        t.done = stillFinished(meta, t.metaAt, t.msgAt)
      }
      // Notifications can sit in another agent's file, so each agent's state is settled once all files are read.
      for (const [agentId, t] of tracks) {
        if (!before.has(agentId)) continue
        const n = notes.get(agentId) ?? (t.item.toolUseId ? notes.get(t.item.toolUseId) : undefined)
        const last = Date.parse(t.item.lastAt ?? '')
        // A notification counts only when nothing came after it: a stopped agent can be resumed.
        const noted = !!n && (!Number.isFinite(last) || Date.parse(n.at) >= last - NOTE_SLACK_MS)
        t.item.finished = t.done || t.interrupted || noted
        const stop = !t.done && (t.interrupted || (noted && n?.status === 'killed'))
        if (stop) t.item.stopped = true
        else delete t.item.stopped
        t.item.at = t.item.lastAt ?? t.item.startedAt ?? ''
        if (JSON.stringify(t.item) !== before.get(agentId)) out.push({ ...t.item })
      }
    } finally {
      busy = false
    }
    if (out.length && !stopped) onItems(out)
  }

  void scan()
  const poll = setInterval(() => void scan(), 1000)
  return () => {
    stopped = true
    clearInterval(poll)
  }
}

/**
 * The items at the end of each unfinished subagent's transcript, to find the call one of them asks permission
 * for. The tail is enough: Claude Code writes the call just before it asks.
 */
export async function agentTails(dir: string, id: string, configDir?: string | null, bytes = 256 * 1024): Promise<AgentCalls[]> {
  const d = agentsDir(dir, id, configDir)
  if (!existsSync(d)) return []
  const out: AgentCalls[] = []
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.meta.json')) continue
    try {
      const meta = JSON.parse(await readFile(join(d, f), 'utf8')) as Meta
      const log = join(d, f.replace(/\.meta\.json$/, '.jsonl'))
      if (!existsSync(log)) continue
      // A resumed agent keeps `finished` in its meta while it writes on (see stillFinished).
      if (meta.finished && statSync(log).mtimeMs <= statSync(join(d, f)).mtimeMs + RESUME_SLACK_MS) continue
      const size = statSync(log).size
      const from = Math.max(0, size - bytes)
      const fh = await open(log, 'r')
      const buf = Buffer.alloc(size - from)
      try {
        await fh.read(buf, 0, buf.length, from)
      } finally {
        await fh.close()
      }
      const lines = buf.toString('utf8').split('\n')
      if (from > 0) lines.shift() // starts mid-line
      const items = lines.flatMap((l) => {
        try {
          return parse(JSON.parse(l), { sidechain: true })
        } catch {
          return []
        }
      })
      out.push({ type: meta.agentType ?? 'agent', items })
    } catch {
      /* being written */
    }
  }
  return out
}
