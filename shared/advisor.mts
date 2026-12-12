// The advisor: a second model that reads the conversation during the turn. It runs on the server, so the
// transcript has the call as `server_tool_use` and the result encrypted: only whether it answered can be shown.
import type { CallData } from './chat.mts'
import { modelName } from './model-choice.mts'

const ERRORS: Record<string, string> = {
  too_many_requests: 'rate limit reached',
  overloaded: 'the model is overloaded',
  execution_time_exceeded: 'it took too long'
}

/** An `advisor_tool_result`'s content as a call's result. */
export function advisorResult(content: unknown): { ok: boolean; text: string } {
  const c = (content ?? {}) as { type?: unknown; error_code?: unknown }
  if (c.type !== 'advisor_tool_result_error') return { ok: true, text: 'Reviewed the conversation' }
  const code = typeof c.error_code === 'string' ? c.error_code : ''
  return { ok: false, text: ERRORS[code] ?? (code.replace(/_/g, ' ') || 'unknown error') }
}

export type AdvisorLook = { state: 'run' | 'ok' | 'err' | 'none'; title: string; model: string; detail: string; ms: number | null }

/**
 * One advisor call with the unanswered tries before it. A call whose request broke off is repeated, and the broken one
 * never gets a result, so the last call says how it went. `over`: the turn went on after it.
 */
export function advisorLook(calls: CallData[], over: boolean, live: boolean): AdvisorLook {
  const c = calls[calls.length - 1]
  const model = modelName(typeof c.args.model === 'string' ? c.args.model : null)
  const r = c.result
  const ms = r?.at && c.at ? Date.parse(r.at) - Date.parse(c.at) : NaN
  const base = { model, ms: ms >= 0 ? ms : null }
  if (r?.ok) return { ...base, state: 'ok', title: 'Advisor', detail: 'reviewed the conversation' }
  if (r) return { ...base, state: 'err', title: 'Advisor failed', detail: r.text }
  if (live && !over) return { ...base, state: 'run', title: 'Asking the advisor', detail: calls.length > 1 ? `try ${calls.length}` : '' }
  return { ...base, state: 'none', title: 'Advisor', detail: 'gave no answer' }
}
