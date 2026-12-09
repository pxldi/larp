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
 * Whether a call is the one a prompt shows: the command holds every row the screen has of it. The description
 * Claude Code draws above the command (one row or wrapped) is taken off first.
 */
export function fits(p: Prompt, call: Pick<PendingCall, 'description' | 'command'>): boolean {
  if (p.title && p.title !== 'Bash command' && p.title !== 'Permission') return false
  const command = squash(call.command)
  const holds = (rows: string[]): boolean => {
    let seen = squash(rows.join(''))
    const d = call.description ? squash(call.description) : ''
    if (d && seen.startsWith(d)) seen = seen.slice(d.length)
    return !seen || command.includes(seen)
  }
  if (holds(p.body)) return true
  // Claude Code may word the description row its own way; with the prompt's head on screen, that row comes first.
  const first = p.body.findIndex((l) => l.trim())
  return !p.cut && first >= 0 && holds(p.body.slice(first + 1))
}

/** "the general-purpose agent" → "general-purpose"; null for "a subagent" and "a background agent". */
function agentType(from: string): string | null {
  return from.match(/^the\s+(.+?)\s+agent$/)?.[1] ?? null
}

/**
 * The call a prompt is about: the newest pending command call that fits it. A prompt from an agent looks in that
 * agent's transcript first (by type when the prompt names one), then in any subagent's; otherwise in the main one.
 */
export function matchCall(p: Prompt, main: TranscriptItem[], agents: AgentCalls[] = []): PendingCall | null {
  const of = (items: TranscriptItem[], agent: string | null): (PendingCall & { at: string })[] =>
    pendingCalls(items).flatMap((t) => {
      const command = str(t.args.command)
      return command && fits(p, { description: str(t.args.description), command })
        ? [{ description: str(t.args.description), command, agent, at: t.at }]
        : []
    })
  const newest = (cs: (PendingCall & { at: string })[]): PendingCall | null => {
    const c = cs.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).at(-1)
    return c ? { description: c.description, command: c.command, agent: c.agent } : null
  }
  if (!p.from) return newest(of(main, null))
  const type = agentType(p.from)
  const side = agents.flatMap((a) => of(a.items, a.type))
  return newest(side.filter((c) => c.agent === type)) ?? newest(side)
}

/** The session list's line for a call: its description, else the command's first line. */
export function callDetail(c: Pick<PendingCall, 'description' | 'command'>): string {
  return (c.description ?? c.command.split('\n').find((l) => l.trim()) ?? c.command).trim().slice(0, 160)
}
