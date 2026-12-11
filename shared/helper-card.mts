// A helper in its lead's chat: the lead's start_helper call becomes a card for the helper it started, with its
// state and one line of what it does now, like a subagent's card. The chat finds the helper by the id in the
// call's result and reads the session live. Pure, no node: imports: the renderer loads it, and the daemon must
// not load chat code (see the held-status note in the vault: it hung the daemon tests once).
import type { Session } from './protocol.ts'
import { crewState, type CrewState } from './helpers.mts'
import { errorLine, failedExit } from './exit.mts'
import { mcpCallArgs } from './panel.mts'
import { stepOf } from './tasks.mts'
import { parseQuestions, type Question } from './clarify.mts'

export const START_HELPER = 'start_helper'

type Args = Record<string, unknown>

/** A start_helper call (Claude Code or agy), or not. */
export const isStartHelperCall = (c: { tool: string; args: Args }): boolean => mcpCallArgs(c, START_HELPER) != null

/** The helper a start_helper call started: the `id` in its result. Null while it runs, or when it was refused. */
export function startedHelper(result: { ok: boolean; text: string } | undefined): string | null {
  if (!result?.ok) return null
  try {
    const r = JSON.parse(result.text) as { id?: unknown } | null
    if (r && typeof r.id === 'string' && r.id) return r.id
  } catch {
    // Not JSON alone: agy puts lines of its own around a result, and may quote it once more.
  }
  return result.text.match(/\\?"id\\?"\s*:\s*\\?"([0-9a-f]{8}-[0-9a-f-]{27})/)?.[1] ?? null
}

/** A start_helper call LARP held because the brief left questions open (shared/clarify.mts); null otherwise. */
export function heldHelper(result: { ok: boolean; text: string } | undefined): Question[] | null {
  if (!result?.ok) return null
  const at = result.text.indexOf('{')
  const end = result.text.lastIndexOf('}')
  if (at < 0 || end <= at) return null
  try {
    const r = JSON.parse(result.text.slice(at, end + 1)) as { started?: unknown; questions?: unknown } | null
    if (r?.started !== false) return null
    const q = parseQuestions(r.questions)
    return q.length ? q : null
  } catch {
    return null
  }
}

/** The card's mark, as a subagent's: running, done, stopped or failed. */
export type HelperMark = 'running' | 'done' | 'stopped' | 'failed'

export interface HelperCardState {
  state: CrewState
  mark: HelperMark
  /** One word or two after the name: "working", "needs you", "reported". */
  label: string
  /** What it does now or how it ended, one line. */
  line: string
  /** It waits for the user: a permission prompt or question in its pane, or a gate only the user opens. */
  needsYou: boolean
  /** The gate it asks to run, while it waits for that. */
  gate: string | null
}

const first = (t: string | null | undefined): string | null => t?.trim().split('\n').find((l) => l.trim())?.trim() ?? null

/** What the card says about a helper. */
export function helperCard(h: Session): HelperCardState {
  const state = crewState(h)
  const gate = h.asking && !h.asking.answer ? h.asking.gate : null
  const needsYou = state === 'attention' || !!gate
  const step = h.running ? stepOf(h.tasks)?.text : null
  const mark: HelperMark =
    state === 'failed' ? 'failed' : state === 'stopped' || state === 'archived' ? 'stopped' : state === 'reported' || state === 'verified' ? 'done' : 'running'
  switch (state) {
    case 'asking':
      return gate
        ? { state, mark, label: 'needs you', line: `Asks to run the gated step "${gate}"`, needsYou, gate }
        : { state, mark, label: 'asks its lead', line: first(h.asking?.question) ?? 'Asks its lead', needsYou, gate }
    case 'attention':
      return { state, mark, label: 'needs you', line: [h.ask?.title, h.ask?.question].filter(Boolean).join(' · ') || 'Waits for you in its pane', needsYou, gate }
    case 'failed':
      return { state, mark, label: h.exit?.code == null ? 'ended by a signal' : `exited with code ${h.exit.code}`, line: (failedExit(h.exit) && errorLine(h.exit.lines)) || 'Its terminal showed nothing', needsYou, gate }
    case 'verified':
      return { state, mark, label: 'verified', line: h.verified!.evidence, needsYou, gate }
    case 'archived':
      return { state, mark, label: 'archived', line: h.archiveReason ? `Archived unverified: ${h.archiveReason}` : (first(h.last?.text) ?? 'Archived'), needsYou, gate }
    case 'stopped':
      return { state, mark, label: 'stopped', line: first(h.last?.text) ?? 'Stopped before it reported', needsYou, gate }
    case 'reported':
      // Its turn ended, but the note about it has not reached the lead yet (a dialog in the lead, or not taken).
      if (h.noteDue && h.running) return { state, mark, label: 'report not delivered yet', line: first(h.last?.text) ?? 'Its turn ended', needsYou, gate }
      return { state, mark, label: 'reported', line: first(h.last?.text) ?? 'Its turn ended', needsYou, gate }
    default:
      return { state, mark, label: 'working', line: step ?? 'Working', needsYou, gate }
  }
}
