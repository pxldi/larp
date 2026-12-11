// How a prompt card (components/PromptCard.tsx) presents one of Claude Code's prompts: which kind it is, what each
// choice looks like, the hint row, and what a key does. Presentation only: picks still go through keysFor with the
// Choice as screen.mts read it, so what reaches the CLI does not depend on anything here. Pure, tested in
// test/promptcard.test.mts.
import type { Choice, Prompt } from '../../../../shared/screen.mts'

export type Kind = 'question' | 'permission' | 'plan' | 'trust'

/** What the prompt asks for, from its title and choices. Anything not recognised is a permission. */
export function promptKind(p: Prompt): Kind {
  const t = p.title ?? ''
  const labels = p.choices.map((c) => c.label)
  if (/^Accessing workspace\b/i.test(t) || labels.some((l) => /\btrust this folder\b/i.test(l))) return 'trust'
  if (/^(Ready to code\?|Exit plan mode\?)/i.test(t) || labels.some((l) => /^Yes, manually approve edits\b/i.test(l))) return 'plan'
  if (/^(Ask\b|Question\b)/.test(t) || p.choices.some((c) => c.other)) return 'question'
  return 'permission'
}

const KIND_LABEL: Record<Kind, string> = { question: 'Question', permission: 'Permission', plan: 'Plan', trust: 'Folder trust' }

/**
 * The card's head: a short label for the kind and the title beside it. A question's title is its topic
 * ("Ask · Color" → Color); a permission names its tool ("Bash command") and the call's description.
 */
export function headOf(p: Prompt, kind: Kind, description: string | null): { label: string; title: string | null } {
  const t = p.title?.trim() || null
  if (kind === 'question') return { label: KIND_LABEL.question, title: t?.replace(/^(Ask|Question)\b\s*·?\s*/, '').trim() || null }
  if (kind === 'trust') return { label: KIND_LABEL.trust, title: null }
  if (kind === 'plan') return { label: KIND_LABEL.plan, title: t }
  return { label: t ?? KIND_LABEL.permission, title: description }
}

const RECOMMENDED = /\s*\(recommended\)/i

/** "Blue (Recommended)" → Blue, recommended. Claude Code's questions mark the option Claude suggests this way. */
export function splitRecommended(label: string): { text: string; recommended: boolean } {
  if (!RECOMMENDED.test(label)) return { text: label, recommended: false }
  const text = label.replace(RECOMMENDED, '').replace(/\s{2,}/g, ' ').trim()
  return text ? { text, recommended: true } : { text: label, recommended: false }
}

/**
 * yes: allow once. always: allow and stop asking (the scope goes in the note). no: refuse. other: the composer's
 * text is the answer. plain: anything else.
 */
export type Tone = 'yes' | 'always' | 'no' | 'other' | 'plain'

export interface Look {
  title: string
  note: string | null
  tone: Tone
  recommended: boolean
}

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** How one choice shows on the card. The label's words all stay on the card, in the title or the note. */
export function lookOf(kind: Kind, c: Choice): Look {
  const { text, recommended } = splitRecommended(c.label)
  // "Yes, and switch to auto mode · auto mode handles these prompts for you": the part after the dot explains.
  const dot = text.indexOf(' · ')
  const head = dot > 0 ? text.slice(0, dot) : text
  // A description row under a permission's choice is mostly the label wrapped on a narrow screen: it reads on.
  const notes = [dot > 0 ? text.slice(dot + 3) : null, c.desc].filter((x): x is string => !!x)
  const note = notes.length ? notes.join(' ') : null
  if (c.other) return { title: text, note, tone: 'other', recommended }
  if (kind !== 'question') {
    const always = head.match(/^Yes, and (always allow|don't ask again)\b\s*(.*)$/i)
    if (always) {
      const scope = [always[2].trim(), note].filter(Boolean).join(' ')
      return {
        title: /^always/i.test(always[1]) ? 'Yes, always allow' : "Yes, don't ask again",
        note: `${scope ? `${upper(scope)}${/[.)]$/.test(scope) ? '' : '.'} ` : ''}No more prompts for these.`,
        tone: 'always',
        recommended
      }
    }
    // A plan's ways to go ahead are all yes: none of them stands out.
    if (/^Yes\b/i.test(head)) return { title: head, note, tone: kind === 'plan' || /^Yes, and\b/i.test(head) ? 'plain' : 'yes', recommended }
    if (/^No\b/i.test(head)) return { title: head, note, tone: 'no', recommended }
  }
  return { title: head, note, tone: 'plain', recommended }
}

/** The choices the card lists as rows (a multi-select's Submit is a button of its own). */
export function rowsOf(p: Prompt): Choice[] {
  return p.choices.filter((c) => !c.submit)
}

/** The hint row under the choices, in Claude Code's own lower-case words. It says what the composer's keys do. */
export function hintOf(p: Prompt): string {
  const digits = p.choices.filter((c) => c.n).map((c) => Number(c.n))
  const other = p.choices.some((c) => c.other)
  const range = digits.length > 1 ? `${Math.min(...digits)}–${Math.max(...digits)}` : digits.length ? String(digits[0]) : ''
  const parts = ['↑/↓ to move']
  if (p.multi) parts.push('enter to tick')
  else if (range && !other) parts.push(`enter or ${range} to pick`)
  else parts.push('enter to pick')
  if (other) parts.push('type below to answer')
  parts.push('esc to cancel')
  return parts.join(' · ')
}

/**
 * The row after `hi` in `dir` among `rows` (choice indexes, in order). Nothing highlighted yet: down starts at the
 * first row, up at the last. It stops at the ends.
 */
export function moveHi(hi: number | null, dir: 1 | -1, rows: number[]): number | null {
  if (!rows.length) return null
  const at = hi == null ? -1 : rows.indexOf(hi)
  if (at < 0) return dir > 0 ? rows[0] : rows[rows.length - 1]
  return rows[Math.min(rows.length - 1, Math.max(0, at + dir))]
}

interface KeyLike {
  key: string
  repeat?: boolean
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
}

export type KeyAct = { move: number | null } | { pick: number } | null

/**
 * A key in the empty composer while a prompt waits. The arrows move a highlight over the card's rows (nothing goes
 * to Claude Code); Enter picks the highlighted row, and only once an arrow has put one there, so an Enter meant for
 * something else never answers. A held Enter does not repeat into the next prompt. Digits stay with the composer.
 */
export function composerKey(e: KeyLike, hi: number | null, rows: number[]): KeyAct {
  if (e.altKey || e.metaKey) return null
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (e.shiftKey || e.ctrlKey) return null
    return { move: moveHi(hi, e.key === 'ArrowDown' ? 1 : -1, rows) }
  }
  if (e.key === 'Enter' && !e.shiftKey && hi != null && rows.includes(hi)) return e.repeat ? { move: hi } : { pick: hi }
  return null
}

export type CardAct = { focus: number } | { pick: number } | { cancel: true } | null

/**
 * A key while a row of the card has the focus: the arrows (and Home, End) move the focus, a digit picks its
 * row as in Claude Code, Escape cancels the prompt. Enter and Space are the row's own click.
 */
export function cardKey(e: KeyLike, at: number | null, p: Prompt): CardAct {
  if (e.altKey || e.metaKey || e.ctrlKey) return null
  const rows = p.choices.map((c) => c.i)
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const to = moveHi(at, e.key === 'ArrowDown' ? 1 : -1, rows)
    return to == null ? null : { focus: to }
  }
  if (e.key === 'Home' && rows.length) return { focus: rows[0] }
  if (e.key === 'End' && rows.length) return { focus: rows[rows.length - 1] }
  if (e.key === 'Escape') return { cancel: true }
  if (/^[1-9]$/.test(e.key) && !e.repeat) {
    const c = p.choices.find((x) => x.n === e.key)
    return c ? { pick: c.i } : null
  }
  return null
}

/**
 * What stays the same while a prompt waits: its title, question and choices, without the cursor and the ticks.
 * A new one clears the highlight.
 */
export function promptKey(p: Prompt | null): string {
  if (!p) return ''
  return JSON.stringify([p.title, p.question, p.multi, p.choices.map((c) => [c.n, c.label])])
}

/**
 * The prompt's body as the card shows it, when there is no call to show instead: without Claude Code's rules (a
 * rule at its end belongs to the box under it), a blank row at most between two, and the indent all rows share.
 */
export function bodyLines(body: string[]): string[] {
  const rows = body.filter((l) => !/^\s*[─━╌▔]{10,}\s*$/.test(l)).filter((l, k, a) => l.trim() || (k > 0 && a[k - 1].trim()))
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop()
  const cut = Math.min(...rows.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length), 99)
  return rows.map((l) => l.slice(Math.min(cut, l.length - l.trimStart().length)))
}
