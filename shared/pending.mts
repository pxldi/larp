// The command a permission prompt is about, from the transcript. The screen holds only what fits (the end of a
// long command), but Claude Code writes the call's tool_use before it asks, so the newest call without a result
// whose text holds what the screen shows is the one waiting. Pure functions; the daemon feeds them the transcripts.
import type { TranscriptItem } from './protocol.ts'
import type { Prompt } from './screen.mts'

type Tool = Extract<TranscriptItem, { k: 'tool' }>

/** A command call waiting for an answer: what the card and the session list show instead of the screen's rows. */
export interface PendingCall {
  description: string | null
  command: string
  /** The subagent's type when the call is in a subagent's transcript; null: the main thread. */
  agent: string | null
}

/** A subagent's transcript: its type (agentType of its meta file) and its items. */
export interface AgentCalls {
  type: string
  items: TranscriptItem[]
}

/** Calls without a result yet, oldest first. */
export function pendingCalls(items: TranscriptItem[]): Tool[] {
  const done = new Set(items.filter((i) => i.k === 'result').map((i) => i.id))
  return items.filter((i): i is Tool => i.k === 'tool' && !done.has(i.id))
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
// The screen wraps and indents; without whitespace both are the same text.
const squash = (s: string): string => s.replace(/\s+/g, '')

/**
 * How well a call fits a prompt: 0 not at all, 1 the command holds the screen's rows, 2 it ends with them, 3 it is
 * them. The description Claude Code draws above the command (one row or wrapped) is taken off first. A prompt with
 * all of its command on screen needs the end or the whole: a short command sits inside many others.
 */
export function fits(p: Prompt, call: Pick<PendingCall, 'description' | 'command'>): number {
  if (p.title !== 'Bash command' && p.title !== 'Permission') return 0
  const command = squash(call.command)
  const rank = (rows: string[]): number => {
    let seen = squash(rows.join(''))
    const d = call.description ? squash(call.description) : ''
    if (d && seen.startsWith(d)) seen = seen.slice(d.length)
    if (!seen) return 0
    if (command === seen) return 3
    if (command.endsWith(seen)) return 2
    return p.hidden && command.includes(seen) ? 1 : 0
  }
  const r = rank(p.body)
  if (r || p.cut) return r
  // Claude Code may word the description row its own way; with the prompt's head on screen, that row comes first.
  const first = p.body.findIndex((l) => l.trim())
  return first >= 0 ? rank(p.body.slice(first + 1)) : 0
}

/** "the general-purpose agent" → "general-purpose"; null for "a subagent" and "a background agent". */
function agentType(from: string): string | null {
  return from.match(/^the\s+(.+?)\s+agent$/)?.[1] ?? null
}

type Found = PendingCall & { at: string; rank: number }

/** The best fit, the newest of equals. */
function best(cs: Found[]): PendingCall | null {
  const c = cs.sort((a, b) => a.rank - b.rank || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).at(-1)
  return c ? { description: c.description, command: c.command, agent: c.agent } : null
}

/**
 * The call a prompt is about: the pending command call that fits it best. A prompt from an agent looks in that
 * agent's transcript first (by type when the prompt names one), then in any subagent's. Any other prompt looks in
 * the main one, then in the subagents': a prompt cut at the top has lost the row that names its agent.
 */
export function matchCall(p: Prompt, main: TranscriptItem[], agents: AgentCalls[] = []): PendingCall | null {
  const of = (items: TranscriptItem[], agent: string | null): Found[] =>
    pendingCalls(items).flatMap((t) => {
      const command = str(t.args.command)
      const description = str(t.args.description)
      const rank = command ? fits(p, { description, command }) : 0
      return command && rank ? [{ description, command, agent, at: t.at, rank }] : []
    })
  const side = agents.flatMap((a) => of(a.items, a.type))
  if (!p.from) return best(of(main, null)) ?? best(side)
  const type = agentType(p.from)
  return best(side.filter((c) => c.agent === type)) ?? best(side)
}

/** The session list's line for a call: its description, else the command's first line. */
export function callDetail(c: Pick<PendingCall, 'description' | 'command'>): string {
  return (c.description ?? c.command.split('\n').find((l) => l.trim()) ?? c.command).trim().slice(0, 160)
}
