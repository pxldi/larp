// Subagents whose run ended while a background command or an agent of their own still works. Claude Code reports such
// an agent as `completed` and writes `finished` in its meta, but it wakes the agent when that work ends and the agent
// reports again. Only the notification's summary tells the two apart. Pure, so it is tested without a renderer.
import { isWaitNote, stoppedTask } from './background.mts'
import type { TranscriptItem } from './protocol.ts'

type Agent = Extract<TranscriptItem, { k: 'agent' }>

/** An agent after its wait note: it waits, or it was stopped (or forgotten) before it reported. */
export type AgentWait = 'waiting' | 'ended'

/** An agent nobody woke in this time does not come back: its session ended or its background work never does. */
const STALE_MS = 12 * 3_600_000

/**
 * The agents whose latest notification was a wait note, by agent id. Matched by task id: a notification after a
 * SendMessage carries that call's tool use id, not the one of the Agent call.
 */
export function agentWaits(items: TranscriptItem[], now = Date.now()): Map<string, AgentWait> {
  const waits = new Map<string, { state: AgentWait; at: number }>()
  const stopCalls = new Map<string, Record<string, unknown>>()
  const end = (id: string | null | undefined): void => {
    const w = id ? waits.get(id) : undefined
    if (w) w.state = 'ended'
  }
  for (const it of items) {
    if (it.k === 'tool' && it.tool === 'TaskStop') stopCalls.set(it.id, it.args)
    else if (it.k === 'result' && it.ok && stopCalls.has(it.id)) {
      // The argument can be the agent's name; the result then has the id.
      end(stoppedTask(stopCalls.get(it.id)!, it.text))
      end(stoppedTask({}, it.text))
    } else if (it.k === 'user' && it.text.includes('<task-notification>')) {
      const id = it.text.match(/<task-id>([^<]+)<\/task-id>/)?.[1].trim()
      if (!id) continue
      if (isWaitNote(it.text)) waits.set(id, { state: 'waiting', at: Date.parse(it.at) })
      else if (/<status>(killed|stopped)<\/status>/.test(it.text)) end(id)
      else waits.delete(id)
    }
  }
  return new Map([...waits].map(([id, w]) => [id, w.state === 'waiting' && now - w.at >= STALE_MS ? 'ended' : w.state]))
}

/** An agent's item with what the session's notifications add: it waits, or it was stopped while it waited. */
export function withWait<A extends Agent>(a: A, wait: AgentWait | undefined): A & { waiting?: boolean } {
  // An interrupt in its own transcript ends the wait too.
  if (wait === 'waiting' && !a.stopped) return { ...a, waiting: true }
  return wait === 'ended' && a.finished ? { ...a, stopped: true } : a
}
