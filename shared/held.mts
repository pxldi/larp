// A session whose turn ended while work it started goes on (its helpers, its background agents) seen from outside the
// session: sidebar, tabs, office, `larp ls`, the MCP tools and the desktop notification. The daemon counts what
// will come back to the session (Session.waitsOn); every view reads it through these. Free of the chat code, so
// the daemon and the main process can load it.
import { endedBlocked } from './blocked.mts'
import type { Session, WaitsOn } from './protocol.ts'

const isAgent = (tool: string): boolean => tool === 'Agent' || tool === 'Task'

type Held = Pick<Session, 'running' | 'status' | 'ask' | 'asking' | 'waitsOn'> & Partial<Pick<Session, 'wake' | 'blocked' | 'statusAt'>>

/**
 * What the session waits for after its turn ended, or null when that is the user. Something on its screen that
 * needs the user (a permission, a question, a plan to approve) or a gate waiting for a go wins over the wait.
 */
export function waitsOn(s: Held): WaitsOn | null {
  const w = s.waitsOn
  if (!w || !s.running || s.status !== 'waiting' || s.ask) return null
  if (s.asking?.gate && s.asking.answer == null) return null
  return w.helpers + w.agents > 0 ? w : null
}

/**
 * "waiting on 2 helpers", "waiting on 1 agent", "waiting on 1 helper and 2 agents". A helper that waits for the user
 * names itself instead ("helper needs you: API"): that is where the user has to act, not in the lead.
 */
export function waitsOnText(w: WaitsOn): string {
  if (w.needs?.length) return `${w.needs.length === 1 ? 'helper needs' : 'helpers need'} you: ${w.needs.join(', ')}`
  const n = (k: number, one: string): string => `${k} ${one}${k === 1 ? '' : 's'}`
  const parts = [w.helpers ? n(w.helpers, 'helper') : '', w.agents ? n(w.agents, 'agent') : ''].filter(Boolean)
  return `waiting on ${parts.join(' and ')}`
}

/** The commands that run on in the background of a session whose turn is the user's; 0 in any other state. */
export const backgroundOf = (s: Held & Pick<Session, 'bgCommands'>): number => (turnOf(s) === 'waiting' ? (s.bgCommands ?? 0) : 0)

/** "your turn, 2 background tasks running": `label` with what still runs. */
export const withBackground = (label: string, n: number): string => (n ? `${label}, ${n} background task${n === 1 ? '' : 's'} running` : label)

/** How a session's state reads from outside: `held` is a turn that ended while its helpers or agents work on. */
export type Turn = 'attention' | 'waiting' | 'held' | 'working' | 'stopped'

export function turnOf(s: Held): Turn {
  if (!s.running) return 'stopped'
  // A prompt on screen counts too: a hook can write "working" after the one that said it needs me.
  if (s.status === 'attention' || s.ask) return 'attention'
  // A helper stopped at a gate waits for a go, which the user may give on its gate card.
  if (s.asking?.gate && s.asking.answer == null) return 'attention'
  if (s.status === 'working') return 'working'
  return waitsOn(s) ? 'held' : 'waiting'
}

/**
 * Which desktop notification a session update earns: "needs you", "your turn" or none. A turn that ends while
 * helpers or agents work on earns none; "your turn" comes once the last of them has reported back and Claude is
 * done with that, or at once when they were stopped. A turn a background event started (`wake`: a Monitor event, a
 * finished command, a scheduled wake-up) earns no "your turn" unless `wakeups` is on; a prompt it ends on still
 * needs the user and rings, and so does a turn auto mode blocked a call in: nothing goes on until the user acts.
 * A block from an earlier turn, still unanswered, does not ring again.
 */
export function ringFor(prev: Held | undefined, s: Held, wakeups = false): 'attention' | 'waiting' | null {
  const kind = ring(prev, s)
  return kind === 'waiting' && s.wake && !wakeups && !blockedThisTurn(prev, s) ? null : kind
}

/** Whether the turn that just ended had a block: one newer than the moment it started working. */
function blockedThisTurn(prev: Held | undefined, s: Held): boolean {
  const b = endedBlocked(s)
  if (!b) return false
  const from = prev?.status === 'working' && prev.statusAt ? Date.parse(prev.statusAt) : NaN
  return Number.isNaN(from) || Date.parse(b.at) >= from - 2000
}

/** A helper stopped at a gate that its lead left shut when its turn ended: the go is the user's now. */
const gateForUser = (s: Held | undefined): boolean => !!s?.asking?.gate && s.asking.answer == null && !!s.asking.leadDone

function ring(prev: Held | undefined, s: Held): 'attention' | 'waiting' | null {
  if (!s.running) return null
  // A gate needs the user's go while the helper's status stays "working" (its ask_lead call polls), and its lead
  // no longer rings "your turn" for it (helpersOwed). The helper rings once per question, but only after the lead's
  // turn, since a standing approval or the user's earlier words can let the lead open it itself.
  if (gateForUser(s) && !(gateForUser(prev) && prev!.asking!.id === s.asking!.id)) return 'attention'
  if (prev?.status === s.status) return s.status === 'waiting' && prev.running && turnOf(prev) === 'held' && turnOf(s) === 'waiting' ? 'waiting' : null
  if (s.status === 'attention') return 'attention'
  return s.status === 'waiting' && turnOf(s) !== 'held' ? 'waiting' : null
}

/**
 * At most one "your turn" per session in `gapMs`. Monitor events can end a turn every few seconds, and a user who
 * is away needs one note, not one per turn. "Needs you" always rings. `reset()` when the user looks at the app.
 */
export class RingGap {
  private last = new Map<string, number>()
  private gapMs: number
  constructor(gapMs = 60_000) {
    this.gapMs = gapMs
  }

  take(id: string, kind: 'attention' | 'waiting', now: number): boolean {
    if (kind !== 'waiting') return true
    const t = this.last.get(id)
    if (t != null && now - t < this.gapMs) return false
    this.last.set(id, now)
    return true
  }

  reset(): void {
    this.last.clear()
  }
}

type Helper = Pick<Session, 'id' | 'key' | 'name' | 'parent' | 'archived' | 'running' | 'status' | 'ask' | 'asking' | 'waitsOn'>

/**
 * A lead's helpers that wait for the user in their own pane: a permission, a question, a gate. The helper's dot
 * says so; its lead stays held (helpersOwed), so one thing that needs the user is not shown as two.
 */
export const helpersNeedingYou = <T extends Helper>(leadId: string, all: T[]): T[] =>
  all.filter((c) => c.parent === leadId && !c.archived && turnOf(c) === 'attention')

/**
 * How many of a lead's helpers will come back to it on their own. One at work or waiting for the user does, and
 * so does one whose report is on its way (`owed`: the daemon has it queued, is reading it or typed it in and the
 * lead has not started on it yet), or one that itself waits for its agents. One that asked the lead waits for the
 * lead, unless the user has to act first (a gate, or a prompt on its screen while the question is open).
 */
export function helpersOwed(leadId: string, all: Helper[], owed: ReadonlySet<string> = new Set()): number {
  const needs = new Set(helpersNeedingYou(leadId, all).map((c) => c.id))
  return all.filter(
    (c) =>
      c.parent === leadId &&
      !c.archived &&
      (owed.has(c.id) ||
        needs.has(c.id) ||
        (c.running && (c.status !== 'waiting' || !!waitsOn(c)) && !(c.asking && c.asking.answer == null)))
  ).length
}

/** Background commands among background() tasks, counting only those started at `since` or later (this process). */
export const commandsIn = (open: { tool: { tool: string }; at: number }[], since = 0): number =>
  open.filter((b) => !isAgent(b.tool.tool) && b.at >= since).length

/** Background agents among background() tasks, counting only those started at `since` or later (this process). */
export const agentsIn = (open: { tool: { tool: string }; at: number }[], since = 0): number =>
  open.filter((b) => isAgent(b.tool.tool) && b.at >= since).length
