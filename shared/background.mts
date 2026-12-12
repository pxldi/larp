// Calls that Claude Code runs in the background: started there (run_in_background), moved there by Ctrl+B in
// its terminal, or moved there by Claude Code itself (at a timeout, or so a queued message reaches the model).
// Pure, so the record shapes and the button's timing can be tested without a renderer.
import type { TranscriptItem } from './protocol.ts'

/** The byte Ctrl+B sends. Claude Code moves its running foreground commands and subagents to the background on it. */
export const CTRL_B = '\x02'

/** How long a call runs before the button shows, so short commands do not make it flicker. */
export const BG_DELAY = 3000
/** How long "Running in background" waits for the transcript; then the button comes back, in case the key was missed. */
export const BG_WAIT = 10_000

/** Calls that Ctrl+B can move: a command, a subagent. */
export const canBackground = (tool: string): boolean => tool === 'Bash' || tool === 'Agent' || tool === 'Task'

const isAgent = (tool: string): boolean => tool === 'Agent' || tool === 'Task'

/**
 * The background task a Bash result handed its command to, from the result's text. Claude Code words it three ways:
 * "Command running in background with ID: X" (run_in_background), "Command was manually backgrounded by user with
 * ID: X" (Ctrl+B) and "Command was moved to the background (ID: X)" (moved by Claude Code).
 */
export function bgTaskInText(text: string): string | null {
  return (
    text.match(/^Command (?:running in background|was manually backgrounded by user) with ID: (\w+)/)?.[1] ??
    text.match(/^Command was moved to the background \(ID: (\w+)\)/)?.[1] ??
    null
  )
}

/**
 * The background task a call's result handed it to, or null when the result is the call's real end. `bg` is the
 * task id the daemon read from the record (`backgroundTaskId`, or an agent's `async_launched`); the text is the
 * fallback for records without it.
 */
export function backgroundId(result: { id: string; text: string; bg?: string }, tool: string): string | null {
  if (result.bg) return result.bg
  if (isAgent(tool)) return /^Async agent launched/.test(result.text) ? result.id : null
  return bgTaskInText(result.text)
}

/**
 * What the "Run in background" control of a running call shows. `startedAt` is when the call was made, `shownAt`
 * when it last showed as running here: a call that waited on a permission prompt counts its delay from the answer.
 * `sentAt` is when Ctrl+B last went to the session: it moves every foreground call there, so a call that was
 * running then shows as on its way until it ends.
 */
export function bgControl(o: { tool: string; startedAt: number; shownAt: number; now: number; sentAt: number | null }): 'none' | 'button' | 'sent' {
  if (!canBackground(o.tool)) return 'none'
  if (o.sentAt != null && o.now - o.sentAt < BG_WAIT && o.startedAt <= o.sentAt) return 'sent'
  return o.now - Math.max(o.startedAt, o.shownAt) >= BG_DELAY ? 'button' : 'none'
}

/** Whether a notification's summary says the agent only paused: its own background work wakes it again. */
export const waitSummary = (summary: string | null | undefined): boolean => /^Agent "[\s\S]*" is waiting on its own background work$/.test(summary?.trim() ?? '')

/** The same, for a whole `<task-notification>` message. */
export const isWaitNote = (text: string): boolean => waitSummary(text.match(/<summary>([\s\S]*?)<\/summary>/)?.[1])

type Tool = Extract<TranscriptItem, { k: 'tool' }>

/** The task a TaskStop call stopped: from its arguments, or from the result's "Successfully stopped task: X". */
export function stoppedTask(args: Record<string, unknown>, text: string): string | null {
  const arg = args.task_id ?? args.shell_id
  if (typeof arg === 'string' && arg) return arg
  return text.match(/Successfully stopped task: (\w+)/)?.[1] ?? null
}

/**
 * Commands and agents Claude left running in the background that have not reported back yet or been stopped with
 * TaskStop. A notification counts
 * whether it started a turn or was handed over in the middle of one. An agent whose own transcript says it finished
 * is done too: its notification can wait a long time (the main thread sits at a permission prompt). One that waits on
 * background work of its own is not done, though its transcript says so (shared/agent-waits.mts).
 */
export function background(items: TranscriptItem[], now = Date.now()): { tool: Tool; at: number }[] {
  const b = new Background()
  b.add(items)
  return b.list(now)
}

/** background() fed a transcript as it grows (the daemon follows every running session's transcript). */
export class Background {
  /** Calls without a result yet. */
  private calls = new Map<string, Tool>()
  private open = new Map<string, { tool: Tool; at: number; waiting?: boolean }>()
  /** Agents started in the background, by agent id: one that reported can be resumed and then wait. */
  private agents = new Map<string, Tool>()
  private finished = new Set<string>()
  /** How many tasks a notification closed so far (a report can start a turn; a TaskStop cannot). */
  reported = 0

  add(items: TranscriptItem[]): void {
    const { calls, open, finished, agents } = this
    for (const it of items) {
      if (it.k === 'agent') {
        if (it.finished) finished.add(it.toolUseId)
        else finished.delete(it.toolUseId)
        // Interrupted: nothing wakes it any more.
        const b = it.stopped ? open.get(it.agentId) : undefined
        if (b) b.waiting = false
      } else if (it.k === 'tool') calls.set(it.id, it)
      else if (it.k === 'result') {
        const t = calls.get(it.id)
        if (!t) continue
        calls.delete(it.id)
        if (t.tool === 'TaskStop') {
          // A stopped task gets no notification. The id is in the call (task_id, shell_id before) and in the result.
          const id = stoppedTask(t.args, it.text)
          if (id) open.delete(id)
          continue
        }
        const task = backgroundId(it, t.tool)
        if (task) {
          open.set(task, { tool: t, at: Date.parse(t.at) })
          if (isAgent(t.tool)) agents.set(task, t)
        }
      } else if (it.k === 'user' && it.text.includes('<task-notification>')) {
        const task = it.text.match(/<task-id>([^<]+)<\/task-id>/)?.[1]
        const agent = task ? agents.get(task) : undefined
        if (task && agent && isWaitNote(it.text)) {
          open.set(task, { tool: agent, at: Date.parse(it.at), waiting: true })
          continue
        }
        const use = it.text.match(/<tool-use-id>([^<]+)<\/tool-use-id>/)?.[1]
        const before = open.size
        if (task) open.delete(task)
        if (use) for (const [k, b] of open) if (b.tool.id === use) open.delete(k)
        this.reported += before - open.size
      }
    }
  }

  list(now = Date.now()): { tool: Tool; at: number }[] {
    // Nothing runs for days in the background; older ones died with an earlier run of the session.
    return [...this.open.values()].filter((b) => (b.waiting || !this.finished.has(b.tool.id)) && now - b.at < 12 * 3_600_000)
  }
}
