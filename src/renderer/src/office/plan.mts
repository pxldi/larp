// What the office shows, worked out from the sessions alone: who sits where, what each blob does at its
// desk, and when a lead walks over to a helper. No React and no DOM here, so the tests can run it.
import type { Session, TranscriptItem } from '../../../../shared/protocol.ts'
import type { Group } from '../lib/status.mts'
import { currentTurn } from '../../../../shared/chat.mts'

/**
 * What a blob does at its desk.
 * type: edits and writes. read: reads and searches. web: fetches and browses. command: watches a command run.
 * think: between tools. hand: waits for the user (permission, question). ask: waits for its lead's answer.
 * turn: done with its turn, waiting for the user. sleepy: started, nothing asked yet. gone: stopped.
 * queued: a helper that has not started yet. wait: done with its turn, waiting for its helpers or background
 * agents to come back (sits back, thinking dots, hands off the keys).
 */
export type Pose = 'type' | 'read' | 'web' | 'command' | 'think' | 'hand' | 'ask' | 'turn' | 'wait' | 'sleepy' | 'gone' | 'queued'

type Tool = Extract<TranscriptItem, { k: 'tool' }>

/** The tool call running right now in the current turn, or null between tools. */
export function currentTool(items: TranscriptItem[]): Tool | null {
  const { from } = currentTurn(items)
  const done = new Set<string>()
  let tool: Tool | null = null
  for (let i = from; i < items.length; i++) {
    const it = items[i]
    if (it.k === 'result') done.add(it.id)
    else if (it.k === 'tool' && it.tool !== 'AskUserQuestion') tool = it
  }
  return tool && !done.has(tool.id) ? tool : null
}

const WEB = /^(WebFetch|WebSearch)$|^mcp__.*(browser|chrome|playwright|fetch|web)/i

/** The pose for a tool call. */
export function poseOfTool(tool: string | null): Pose {
  if (!tool) return 'think'
  if (WEB.test(tool)) return 'web'
  if (/^(Bash|BashOutput|KillShell|Monitor)$/.test(tool)) return 'command'
  if (/^(Read|Grep|Glob|LS|NotebookRead)$/.test(tool)) return 'read'
  if (/^(Agent|Task|ToolSearch|Skill)$/.test(tool) || LEAD_TOOL.test(tool)) return 'think'
  return 'type'
}

/** The pose from the session alone; `tool` is what its transcript says runs now (only asked while it works). */
export function poseOf(s: Session, group: Group, tool: string | null): Pose {
  if (!s.running) return s.queued ? 'queued' : 'gone'
  if (group === 'attention') return 'hand'
  if (s.asking && s.asking.answer == null) return 'ask'
  // A session that finished a turn waits for the user, awake; one never asked anything dozes.
  if (group === 'waiting') return s.status === 'new' ? 'sleepy' : 'turn'
  if (group === 'held') return 'wait'
  return poseOfTool(tool)
}

const short = (p: unknown): string => (typeof p === 'string' ? (p.split('/').pop() ?? p) : '')
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** What a tool call is doing, in a few words, for the tooltip. */
export function doing(t: Pick<Tool, 'tool' | 'name' | 'args'>): string {
  const a = t.args
  switch (t.tool) {
    case 'Bash': {
      // Claude's own description of the command reads better than the command line.
      const what = str(a.description)
      if (what) return what.length > 40 ? `${what.slice(0, 39)}…` : what
      const cmd = (str(a.command) ?? '').split('\n')[0].replace(/^(cd \S+ &&\s*)+/, '')
      return cmd ? `Running ${cmd.length > 40 ? `${cmd.slice(0, 39)}…` : cmd}` : 'Running a command'
    }
    case 'Read':
      return `Reading ${short(a.file_path) || 'a file'}`
    case 'Write':
      return `Writing ${short(a.file_path) || 'a file'}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editing ${short(a.file_path ?? a.notebook_path) || 'a file'}`
    case 'Grep':
    case 'Glob':
      return 'Searching the code'
    case 'WebSearch':
      return 'Searching the web'
    case 'WebFetch':
      try {
        return `Fetching from ${new URL(String(a.url)).host}`
      } catch {
        return 'Reading a page'
      }
    case 'Agent':
    case 'Task':
      return `Briefing ${str(a.subagent_type) ?? 'an agent'}`
  }
  const lead = LEAD_TOOL.exec(t.tool)
  if (lead) return LEAD_WORDS[lead[1]] ?? 'Talking to a helper'
  const mcp = t.tool.match(/^mcp__([^_]+(?:_[^_]+)*?)__/)
  if (mcp) return `Using ${mcp[1].replace(/[-_]/g, ' ')}`
  return `Using ${t.name || t.tool}`
}

/** The words in the tooltip for a pose without a tool. */
export const POSE_WORDS: Record<Pose, string> = {
  type: 'Typing',
  read: 'Reading',
  web: 'On the web',
  command: 'Running a command',
  think: 'Thinking',
  hand: 'Needs you',
  ask: 'Asking its lead',
  turn: 'Your turn',
  wait: 'Waiting on its helpers or agents',
  sleepy: 'Idle',
  gone: 'Gone home',
  queued: 'Waits for a free desk'
}

// The LARP MCP tools that a lead uses on one of its helpers. Claude Code names them mcp__larp__<name>;
// the end of the name is enough, so other CLIs' spellings match too.
const LEAD_TOOL = /(?:^|__|[._])(message_helper|answer_helper|open_gate|helper_status|read_session|mark_verified|stop_helper|start_helper)$/
const LEAD_WORDS: Record<string, string> = {
  message_helper: 'Walking over to a helper',
  answer_helper: 'Answering a helper',
  open_gate: 'Opening a gate for a helper',
  helper_status: 'Checking on a helper',
  read_session: 'Reading over a shoulder',
  mark_verified: 'Checking a report',
  stop_helper: 'Sending a helper home',
  start_helper: 'Setting up a desk'
}

/** Which of `lead`'s helpers a value names: an id, the start of one, or a key or name. */
export function helperNamed(v: unknown, lead: string, sessions: Session[]): string | null {
  if (typeof v !== 'string' || !v) return null
  const mine = sessions.filter((s) => s.parent === lead)
  return (mine.find((s) => s.id === v) ?? mine.find((s) => s.key === v) ?? mine.find((s) => s.name === v) ?? mine.find((s) => v.length >= 6 && s.id.startsWith(v)))?.id ?? null
}

/**
 * The helpers a lead walks over to for the tool calls in `items` it has not seen yet, oldest first.
 * `seen` holds the tool ids already handled and gets the new ones. Calls older than `maxAge` ms (history
 * replayed on subscribe) are marked seen without a walk. A new helper (start_helper) is visited once its id is
 * in the call's result.
 */
export function visitsIn(items: TranscriptItem[], lead: string, sessions: Session[], seen: Set<string>, now: number, maxAge = 60_000): string[] {
  const results = new Map<string, string>()
  for (const it of items) if (it.k === 'result') results.set(it.id, it.text)
  const out: string[] = []
  for (const it of items) {
    if (it.k !== 'tool' || seen.has(it.id)) continue
    const m = LEAD_TOOL.exec(it.tool)
    if (!m) {
      seen.add(it.id)
      continue
    }
    if (now - Date.parse(it.at) > maxAge) {
      seen.add(it.id)
      continue
    }
    let target: string | null
    if (m[1] === 'start_helper') {
      const r = results.get(it.id)
      if (r == null) continue
      target = helperNamed(/"id"\s*:\s*"([^"]+)"/.exec(r)?.[1], lead, sessions)
      // The new helper may reach the office a moment after the result: try again with the next update.
      if (!target) {
        if (now - Date.parse(it.at) > 15_000) seen.add(it.id)
        continue
      }
    } else target = helperNamed(it.args.session, lead, sessions)
    seen.add(it.id)
    if (target && out.at(-1) !== target) out.push(target)
  }
  return out
}

/** A group of desks on the floor: a lead with its helpers (on a rug), or sessions on their own. */
export interface Pod {
  lead: string | null
  desks: string[]
}

export interface Seating {
  pods: Pod[]
  /** Stopped sessions left out to keep the office small. */
  away: number
}

const created = (a: Session, b: Session): number => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

/**
 * Who sits where. Desks follow the order sessions were started in, so nobody moves when another one changes.
 * A lead sits first on its rug and its helpers next to it; sessions on their own share one group of desks,
 * where the first of them would sit. Archived sessions are not in the office; stopped
 * ones keep a dark desk while there is room (up to `max` desks), the most recently stopped first.
 */
export function seating(all: Session[], max = 16): Seating {
  const list = all.filter((s) => !s.archived)
  const ids = new Set(list.map((s) => s.id))
  const helpersOf = new Map<string, Session[]>()
  for (const s of list) if (s.parent && ids.has(s.parent)) helpersOf.set(s.parent, [...(helpersOf.get(s.parent) ?? []), s])
  const tops = list.filter((s) => !s.parent || !ids.has(s.parent)).sort(created)

  // A stopped session is in only while it is one of the `room` newest stopped ones; a helper of a running lead
  // always is, so a team stays together.
  const running = list.filter((s) => s.running || s.queued).length
  const room = Math.max(0, max - running)
  const stopped = list.filter((s) => !s.running && !s.queued)
  const teamOfLive = (s: Session): boolean => !!s.parent && !!list.find((l) => l.id === s.parent && l.running)
  const keep = new Set(stopped.filter(teamOfLive).map((s) => s.id))
  const rest = stopped.filter((s) => !keep.has(s.id)).sort((a, b) => (b.statusAt ?? b.createdAt).localeCompare(a.statusAt ?? a.createdAt))
  for (const s of rest) {
    if (keep.size >= room) break
    keep.add(s.id)
  }
  // A lead with a helper in the office keeps its own desk too.
  for (const [lead, hs] of helpersOf) if (hs.some((h) => h.running || h.queued || keep.has(h.id))) keep.add(lead)
  const shown = (s: Session): boolean => s.running || !!s.queued || keep.has(s.id)

  const pods: Pod[] = []
  let loose: Pod | null = null
  for (const t of tops) {
    if (!shown(t)) continue
    const hs = (helpersOf.get(t.id) ?? []).sort(created).filter(shown)
    if (hs.length || t.kind === 'orchestrator') {
      pods.push({ lead: t.id, desks: [t.id, ...hs.map((h) => h.id)] })
    } else {
      if (!loose) pods.push((loose = { lead: null, desks: [] }))
      loose.desks.push(t.id)
    }
  }
  const away = list.filter((s) => !shown(s)).length
  return { pods, away }
}

/** A group of desks as `fit` sees it: how many, and whether it sits on a rug (which takes some room). */
export interface PodSize {
  n: number
  team: boolean
}

/**
 * The desk width that fits the groups of desks in a `w` × `h` floor, laid out as the floor does it: groups
 * side by side while they fit in a line, a group too wide for one line wrapping onto lines of its own. As large
 * as it can be (up to `big`) while every desk shows without scrolling, never smaller than `small`. A desk is
 * `ratio` times as tall as it is wide, plus `label` px for its name; `gap` px between desks and groups.
 */
export function fit(pods: PodSize[], w: number, h: number, o: { small?: number; big?: number; ratio?: number; gap?: number; label?: number; rug?: number } = {}): number {
  const { small = 112, big = 300, ratio = 0.85, gap = 18, label = 22, rug = 26 } = o
  if (!pods.length || w <= 0) return big
  for (let d = big; d > small; d -= 4) {
    let height = 0
    let line = { used: -gap, tall: 0 }
    let lines = 0
    const close = (): void => {
      if (line.used < 0) return
      height += line.tall
      lines++
      line = { used: -gap, tall: 0 }
    }
    for (const p of pods) {
      const pad = p.team ? rug : 0
      const tall = d * ratio + label + (p.team ? 14 : 0)
      const width = p.n * d + Math.max(0, Math.ceil(p.n) - 1) * gap + pad
      if (width <= w) {
        if (line.used + gap + width > w) close()
        line.used += gap + width
        line.tall = Math.max(line.tall, tall)
        continue
      }
      // Too wide for one line: the group wraps over lines of its own.
      close()
      const cols = Math.max(1, Math.floor((w - pad + gap) / (d + gap)))
      const rows = Math.ceil(p.n / cols)
      height += rows * tall + (rows - 1) * gap
      lines++
    }
    close()
    if (height + (lines - 1) * gap <= h) return d
  }
  return small
}
