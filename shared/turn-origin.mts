// Who started a Claude Code turn: the user, or a background event. The user's side is a prompt typed in the terminal
// or sent from LARP, a helper's note to its lead, a manager's message. Background events are a Monitor event, a
// finished background command or agent, an agent's hand-back and a scheduled wake-up (ScheduleWakeup, /loop, cron).
// Claude Code 2.1.345 fires UserPromptSubmit for all of them; LARP's hook keeps the payload, and its Stop hook keeps
// the Stop payload, which lists the session's scheduled prompts. Free of node imports, so tests can load it.

export type TurnOrigin = 'user' | 'event'

/**
 * Notes Claude Code types in for itself. `<task-notification>`: Monitor events (`<event>`), background commands and
 * agents that finished (`<status>`). `<agent-message>`: a subagent's hand-back. `<ci-monitor-event>`: the desktop
 * app's CI watcher.
 */
const EVENT = /^\s*<(task-notification|agent-message|ci-monitor-event)[\s>]/

type Payload = { prompt_id?: unknown; prompt?: unknown }
type StopPayload = { session_crons?: { prompt?: unknown }[] }

const parse = <T,>(raw: string | null | undefined): T | null => {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as unknown
    return v && typeof v === 'object' ? (v as T) : null
  } catch {
    return null
  }
}

/**
 * A cron's prompt can be the autonomous loop's sentinel. Claude Code fires its instructions in its place, which
 * 2.1.345 starts with this heading.
 */
const SENTINEL = /^<<autonomous-loop[\w-]*>>$/
const LOOP_TEXT = /^# Autonomous loop/

/**
 * The prompt of a UserPromptSubmit payload (raw JSON) and who sent it. `stop` is the payload of the Stop hook before
 * it: a scheduled wake-up hands UserPromptSubmit only its prompt text, the same as a typed prompt, but that text is
 * one of the crons the Stop payload lists. Null when the payload is not one.
 */
export function turnOrigin(payload: string | null | undefined, stop?: string | null): { id: string | null; origin: TurnOrigin } | null {
  const p = parse<Payload>(payload)
  if (!p || typeof p.prompt !== 'string') return null
  const id = typeof p.prompt_id === 'string' && p.prompt_id ? p.prompt_id : null
  if (EVENT.test(p.prompt)) return { id, origin: 'event' }
  const crons = parse<StopPayload>(stop)?.session_crons
  const text = p.prompt.trim()
  const scheduled =
    Array.isArray(crons) &&
    crons.some((c) => typeof c?.prompt === 'string' && (c.prompt.trim() === text || (SENTINEL.test(c.prompt.trim()) && LOOP_TEXT.test(text))))
  return { id, origin: scheduled ? 'event' : 'user' }
}

/** The prompt text of a UserPromptSubmit payload (raw JSON); null when it is not one. */
export function promptText(payload: string | null | undefined): string | null {
  const p = parse<Payload>(payload)
  return p && typeof p.prompt === 'string' ? p.prompt : null
}
