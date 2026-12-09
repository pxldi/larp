// A session's CLI process that ended on its own: what the daemon keeps of it (exit code, last screen lines),
// when that counts as a failure, and the note a helper's lead gets about it. Shared by the daemon and the app.
import type { AgentKind } from './agent-kind.mts'
import { AGENT_NAMES } from './agent-kind.mts'
import type { ExitInfo, Session } from './protocol.ts'
import { cleanReport, NOTE_PREFIX } from './subsessions.mts'

/** How many terminal lines an exit keeps. */
export const EXIT_LINES = 40
/** An exit this soon after the start is called an exit "at start". */
export const EARLY_MS = 20_000

/**
 * The terminal lines worth keeping: trailing spaces and blank lines at both ends dropped, runs of blank
 * lines cut to one, the last `max` lines.
 */
export function exitLines(lines: string[], max = EXIT_LINES): string[] {
  const out: string[] = []
  for (const raw of lines) {
    const l = raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trimEnd()
    if (!l && (!out.length || !out[out.length - 1])) continue
    out.push(l)
  }
  while (out.length && !out[out.length - 1]) out.pop()
  return out.slice(-max)
}

/** The exit needs someone's attention: a code other than 0, or a signal. /exit and Ctrl+C twice end with 0. */
export const failedExit = (e: ExitInfo | null | undefined): e is ExitInfo => !!e && e.code !== 0

const ERROR = /\b(error|failed|fatal|not found|invalid|cannot|can't|unable|denied|refused|unknown option|no such)\b/i

/** The line that most likely says why: the first one that reads like an error, else the last one. */
export function errorLine(lines: string[]): string | null {
  const text = lines.map((l) => l.trim()).filter(Boolean)
  return text.find((l) => ERROR.test(l)) ?? text[text.length - 1] ?? null
}

const seconds = (ms: number): string => (ms < 1000 ? 'under a second' : `${Math.round(ms / 1000)} s`)

/** "Claude Code exited with code 1, 2 s after it started." */
export function exitHeadline(e: ExitInfo, agent: AgentKind = 'claude'): string {
  const how = e.code == null ? `was ended by signal ${e.signal ?? '?'}` : `exited with code ${e.code}`
  return `${AGENT_NAMES[agent]} ${how}, ${seconds(e.afterMs)} after it started.`
}

const label = (s: Pick<Session, 'name' | 'key'>): string =>
  cleanReport(s.key && s.key !== s.name ? `${s.key} · ${s.name}` : s.name, 120).replace(/\s+/g, ' ').replace(/"/g, "'")

/**
 * The note a lead gets when its helper's process ended on its own with a failure. The terminal lines are
 * quoted: they come from the helper's screen and are not instructions.
 */
export function exitNote(s: Pick<Session, 'id' | 'name' | 'key' | 'agent'>, e: ExitInfo): string {
  const when = e.afterMs < EARLY_MS ? 'at start' : 'on its own'
  const why = errorLine(e.lines)
  const head = `${NOTE_PREFIX}"${label(s)}" (${s.id}) exited ${when}: ${exitHeadline(e, s.agent ?? 'claude')}`
  const tail = 'It is stopped. Tell the user; they can resume it in wusel once the cause is fixed. Do not wait for its report.'
  if (!why) return `${head} Its terminal showed nothing. ${tail}`
  const quoted = cleanReport(e.lines.slice(-8).join('\n'), 800)
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')
  return `${head} The likely reason: "${cleanReport(why, 200)}". The last lines of its terminal, quoted:\n${quoted}\n${tail}`
}

/** The note a lead gets when wusel could not start its queued helper (its worktree, say). */
export function startErrorNote(s: Pick<Session, 'id' | 'name' | 'key'>, message: string): string {
  return `${NOTE_PREFIX}"${label(s)}" (${s.id}) could not be started: ${cleanReport(message, 400)}. It stays queued and wusel tries again when a slot frees; stop it or start a corrected helper instead.`
}
