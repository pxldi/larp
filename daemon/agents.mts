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
      if (meta.finished) continue
      const log = join(d, f.replace(/\.meta\.json$/, '.jsonl'))
      if (existsSync(log) && Date.now() - statSync(log).mtimeMs < 600_000) n++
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

  const scan = async (): Promise<void> => {
    if (busy || stopped || !existsSync(d)) return
    busy = true
    const out: TranscriptItem[] = []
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
        const before = t ? JSON.stringify(t.item) : ''
        if (!t) {
          t = {
            offset: 0,
            rest: '',
            call: null,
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
              tools: 0,
              last: null,
              startedAt: null,
              lastAt: null
            }
          }
          tracks.set(agentId, t)
        }
        t.item.finished = !!meta.finished
        t.item.model = meta.model ?? t.item.model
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
              const r = JSON.parse(l) as { timestamp?: string }
              if (r.timestamp) {
                t.item.startedAt ??= r.timestamp
                t.item.lastAt = r.timestamp
              }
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
        t.item.at = t.item.lastAt ?? t.item.startedAt ?? ''
        if (JSON.stringify(t.item) !== before) out.push({ ...t.item })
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
      if (meta.finished) continue
      const log = join(d, f.replace(/\.meta\.json$/, '.jsonl'))
      if (!existsSync(log)) continue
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
