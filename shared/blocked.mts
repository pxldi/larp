// Tool calls that Claude Code's auto mode blocked. Claude Code 2.1.345 writes such a call's result as an error whose
// text starts "Permission for this action was denied by the Claude Code auto mode classifier. Reason: [<category>]"
// and marks the record `toolDenialKind: "automode-blocked"` with `permissionDecision.classifierCategory`. Its
// terminal then shows "Blocked by auto mode · /permissions to review" under the call and a line after the turn; the
// transcript has no record for that line. Light and free of the chat code, so the daemon can load it.
import type { Session, TranscriptItem } from './protocol.ts'

const DENIED = /Permission for this action was denied by the Claude Code auto mode classifier\. Reason: \[([^\]\n]{1,80})\]/

/** "destructive_or_unwanted_actions" as Claude Code words it: "Destructive or Unwanted Actions". */
export function categoryName(slug: string): string {
  const small = new Set(['or', 'and', 'of', 'the', 'with', 'to', 'a', 'in'])
  return slug
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .join(' ')
}

/**
 * The category auto mode named for a blocked call, from its result text, or from the record's own fields when the
 * text lacks it. The text comes first: it belongs to the one result block, the record's fields to the whole record.
 * Null for any other result, also for one auto mode could not check ("automode-unavailable", a passing fault).
 */
export function blockedCategory(text: string, rec?: { toolDenialKind?: unknown; permissionDecision?: { classifierCategory?: unknown } | null }): string | null {
  const m = text.slice(0, 400).match(DENIED)
  if (m) return m[1].trim()
  if (rec?.toolDenialKind !== 'automode-blocked') return null
  const slug = rec.permissionDecision?.classifierCategory
  return typeof slug === 'string' && slug ? categoryName(slug) : 'Auto mode'
}

/** A blocked call as the session list, the notification and the manager tell of it. */
export type Blocked = NonNullable<Session['blocked']>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** What the call wanted to do, in one line: the command for Bash, else the tool and its summary. */
export function blockedWhat(call: { tool: string; summary: string; args: Record<string, unknown> } | undefined): { tool: string; command: string } {
  if (!call) return { tool: '', command: '' }
  const cmd = str(call.args.command)
  return { tool: call.tool, command: (cmd || call.summary || call.tool).split('\n')[0].slice(0, 300) }
}

/** Settings typed through the composer menus and /compact never start a turn (as in chat.mts). */
const SETTING = /^\/(model|effort|fast|autocompact|compact)\b/
const INTERRUPT = /^\[Request interrupted by user/

/**
 * The blocks of the turn the transcript is in, or of the last one when it ended. Fed transcript batches as they come
 * (the daemon follows the file); a new turn starts afresh, by the rules of chat.mts currentTurn: a typed prompt
 * starts one, a message handed over mid-turn never does, a note Claude Code puts in starts one only after the turn
 * ended.
 */
export class TurnBlocks {
  private calls = new Map<string, Extract<TranscriptItem, { k: 'tool' }>>()
  private list: { at: string; category: string; tool: string; command: string }[] = []
  private last: 'none' | 'user' | 'assistant' | 'call' = 'none'
  private ended = false

  /** True when what `value` says changed. */
  add(items: TranscriptItem[]): boolean {
    const before = JSON.stringify(this.value)
    for (const it of items) {
      if (it.k === 'turn' || (it.k === 'user' && INTERRUPT.test(it.text))) {
        this.ended = true
        this.last = 'none'
        this.calls.clear()
      } else if (it.k === 'assistant') this.last = 'assistant'
      else if (it.k === 'tool') {
        this.calls.set(it.id, it)
        this.last = 'call'
      } else if (it.k === 'result') {
        this.last = 'call'
        if (it.blocked) this.list.push({ at: it.at, category: it.blocked, ...blockedWhat(this.calls.get(it.id)) })
      } else if (it.k === 'user' && !it.queued && !SETTING.test(it.text)) {
        const tagged = it.text.trimStart().startsWith('<')
        if (!tagged || this.ended || this.last === 'assistant') {
          this.list = []
          this.ended = false
        }
        this.last = 'user'
      }
    }
    return JSON.stringify(this.value) !== before
  }

  get value(): Blocked | null {
    const b = this.list[this.list.length - 1]
    return b ? { ...b, count: this.list.length } : null
  }
}

/**
 * The block a session's turn ended with, for the views outside the chat: only while the turn is over and the user
 * is to answer. During a turn Claude may still find another way.
 */
export function endedBlocked(s: Pick<Session, 'running' | 'status' | 'blocked' | 'ask'>): Blocked | null {
  return s.running && s.status === 'waiting' && !s.ask && s.blocked ? s.blocked : null
}

/** "blocked: Destructive or Unwanted Actions" (the list's state), with "2 blocked" when more than one call was. */
export const blockedLabel = (b: Blocked): string => `blocked: ${b.category}${b.count > 1 ? ` (${b.count} calls)` : ''}`

/** The notification's text: what was blocked and why. */
export const blockedBody = (b: Blocked): string =>
  [`Blocked by auto mode: ${b.category}`, b.command, b.count > 1 ? `and ${b.count - 1} more blocked` : ''].filter(Boolean).join('\n')

/**
 * Claude Code 2.1.345's /permissions dialog, as recorded: its tab row, and the text of its "Recently blocked" tab
 * (with or without entries). It opens on "Allow"; ←/→ and Tab switch tabs. The list lives in the CLI process only.
 */
export const PERMISSION_TABS = /Permissions\s+Recently blocked\s+Allow\s+Ask\s+Deny/
export const RECENT_TAB = /Commands auto mode recently blocked|No recent blocks/

/**
 * What the chat's "Continue without it" button types: Claude does the rest without the blocked action and says
 * what it could not do. It approves nothing.
 */
export const CONTINUE_TEXT =
  'Auto mode blocked that action. Do not retry it or work around the block. Finish what you can without it, then tell me exactly what did not run and why, so I can decide.'
