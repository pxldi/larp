// The status line command of an agy session: agy pipes its state as JSON on every change. This keeps the
// fields wusel reads in <state>/<id>.line.json and prints a short line for the terminal. Only listed fields
// are kept: agy's JSON also carries the account's email, which must never reach a file.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

export interface AgyLine {
  agent_state: string | null
  tool_confirmation_pending: boolean
  cycle_mode: string | null
  conversation_id: string | null
  model: { id: string | null; effort: string | null } | null
  context_window: { context_window_size: number; used_percentage: number } | null
  workspace: { current_dir: string | null }
  /** How many subagents run, when agy lists them. */
  subagents: number | null
  /** Quota per bucket (gemini-5h, gemini-weekly, 3p-5h, 3p-weekly). */
  quota: Record<string, { remaining_fraction: number | null; reset_time: string | null }> | null
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function pickLine(raw: unknown): AgyLine {
  const j = obj(raw) ?? {}
  const m = obj(j.model)
  const c = obj(j.context_window)
  const q = obj(j.quota)
  const quota: AgyLine['quota'] = q ? {} : null
  for (const [k, v] of Object.entries(q ?? {})) {
    const b = obj(v)
    if (b && /^[\w-]{1,40}$/.test(k)) quota![k] = { remaining_fraction: num(b.remaining_fraction), reset_time: str(b.reset_time) }
  }
  return {
    agent_state: str(j.agent_state),
    tool_confirmation_pending: j.tool_confirmation_pending === true,
    cycle_mode: str(j.cycle_mode),
    conversation_id: str(j.conversation_id),
    model: m ? { id: str(m.id), effort: str(m.effort) } : null,
    context_window: c ? { context_window_size: num(c.context_window_size) ?? 0, used_percentage: num(c.used_percentage) ?? 0 } : null,
    workspace: { current_dir: str(obj(j.workspace)?.current_dir) ?? str(j.cwd) },
    subagents: Array.isArray(j.subagents) ? j.subagents.length : null,
    quota
  }
}

/** What the terminal shows where agy's own footer would be: mode, model, effort. */
export const footer = (l: AgyLine): string => [l.cycle_mode, l.model?.id, l.model?.effort].filter(Boolean).join(' · ')

if (import.meta.main) {
  const out = process.argv[2]
  let raw: unknown = null
  try {
    raw = JSON.parse(readFileSync(0, 'utf8'))
  } catch {
    process.exit(0)
  }
  const line = pickLine(raw)
  if (out) {
    writeFileSync(`${out}.tmp`, JSON.stringify(line))
    renameSync(`${out}.tmp`, out)
  }
  process.stdout.write(footer(line))
}
