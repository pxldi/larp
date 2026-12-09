// Subagents of an agy session as `agent` items, for the chat's cards. agy starts one with invoke_subagent: the
// parent's transcript gets a receipt with the child's conversation id, and the child writes its own
// transcript_full.jsonl under brain/<child id>/. Read here: what it is (role, type), its model, its tool calls
// and the latest one, and whether it is done. agy's own subagents/<id>.json keeps saying SUBAGENT_STATE_ALIVE
// after the child reported, so "done" comes from the child's transcript: its last step answered without
// calling a tool. A child that never gets there (stopped with Esc, or by a resume) counts as done once its
// file has been quiet for QUIET_MS.
import { existsSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import type { TranscriptItem } from '../shared/protocol.ts'
import { agyParser, agyTranscriptPath } from './agy-transcript.mts'
import { activity } from '../shared/tool-phrases.mts'

type AgentItem = Extract<TranscriptItem, { k: 'agent' }>

export const QUIET_MS = 10 * 60_000

interface Tail {
  path: string
  offset: number
  rest: string
}

/** New complete lines of a file since the last call. */
async function more(t: Tail): Promise<string[]> {
  if (!existsSync(t.path)) return []
  const size = statSync(t.path).size
  if (size < t.offset) {
    t.offset = 0
    t.rest = ''
  }
  if (size === t.offset) return []
  const fh = await open(t.path, 'r')
  try {
    const buf = Buffer.alloc(size - t.offset)
    await fh.read(buf, 0, buf.length, t.offset)
    t.offset = size
    const lines = (t.rest + buf.toString('utf8')).split('\n')
    t.rest = lines.pop() ?? ''
    return lines.filter((l) => l.trim())
  } finally {
    await fh.close()
  }
}

type Row = { type?: string; created_at?: string; model?: string; tool_calls?: unknown[] }

interface Child {
  tail: Tail
  parse: ReturnType<typeof agyParser>
  item: AgentItem
  /** The child's last step answered without calling a tool. */
  answered: boolean
  sent: string
}

/**
 * Follow the subagents of the conversation `conversation()` returns (null until agy has picked it).
 * `onItems` gets an `agent` item whenever one of them changes.
 */
export function followAgyAgents(
  data: string,
  conversation: () => string | null,
  onItems: (items: TranscriptItem[]) => void,
  o: { pollMs?: number; now?: () => number } = {}
): () => void {
  const now = o.now ?? Date.now
  const children = new Map<string, Child>()
  // The Agent calls of the parent, so a child's card knows its role and type.
  const calls = new Map<string, Record<string, unknown>>()
  let parent: Tail | null = null
  let parseParent: ReturnType<typeof agyParser> | null = null
  let busy = false
  let stopped = false

  const scan = async (): Promise<void> => {
    const conv = conversation()
    if (busy || stopped || !conv) return
    busy = true
    const out: TranscriptItem[] = []
    try {
      if (!parent) {
        parent = { path: agyTranscriptPath(data, conv), offset: 0, rest: '' }
        parseParent = agyParser({
          onChild: (child, callId, at) => {
            if (children.has(child)) return
            const a = calls.get(callId) ?? {}
            children.set(child, {
              tail: { path: agyTranscriptPath(data, child), offset: 0, rest: '' },
              parse: agyParser({ sidechain: true }),
              answered: false,
              sent: '',
              item: {
                k: 'agent',
                id: `agent:${child}`,
                at,
                agentId: child,
                toolUseId: callId,
                type: typeof a.subagent_type === 'string' && a.subagent_type ? a.subagent_type : 'subagent',
                model: null,
                description: typeof a.description === 'string' ? a.description : '',
                background: false,
                finished: false,
                tools: 0,
                last: null,
                startedAt: at || null,
                lastAt: null
              }
            })
          }
        })
      }
      for (const l of await more(parent))
        for (const it of parseParent!(l)) if (it.k === 'tool' && it.tool === 'Agent') calls.set(it.id, it.args)

      for (const c of children.values()) {
        for (const l of await more(c.tail)) {
          let r: Row
          try {
            r = JSON.parse(l) as Row
          } catch {
            continue
          }
          if (r.created_at) {
            c.item.startedAt ??= r.created_at
            c.item.lastAt = r.created_at
          }
          if (r.model) c.item.model = r.model
          if (r.type === 'PLANNER_RESPONSE') c.answered = !(Array.isArray(r.tool_calls) && r.tool_calls.length)
          else if (r.type === 'SYSTEM_MESSAGE' || r.type === 'USER_INPUT') c.answered = false
          for (const it of c.parse(l))
            if (it.k === 'tool') {
              c.item.tools++
              c.item.last = activity(it.tool, it.args, true)
            }
        }
        const quiet = existsSync(c.tail.path) && now() - statSync(c.tail.path).mtimeMs > QUIET_MS
        c.item.finished = c.answered || quiet
        c.item.at = c.item.lastAt ?? c.item.startedAt ?? ''
        const json = JSON.stringify(c.item)
        if (json !== c.sent) {
          c.sent = json
          out.push({ ...c.item })
        }
      }
    } finally {
      busy = false
    }
    if (out.length && !stopped) onItems(out)
  }

  void scan()
  const poll = setInterval(() => void scan(), o.pollMs ?? 1000)
  return () => {
    stopped = true
    clearInterval(poll)
  }
}
