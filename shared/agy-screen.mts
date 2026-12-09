// Reads Antigravity CLI's terminal screen for a prompt that waits for me (command, edit or file creation
// permission, a question from ask_question, folder trust) and the keys that answer it. The same shapes as
// screen.mts, so the app draws agy prompts with the same cards. Tested against recorded screens.
//
// An agy prompt is a title line, a rule, what it is about, a question, the choices ("> " marks the cursor,
// numbered "1. " for permissions and questions, "[ ]" boxes when several may be ticked) and a hint line
// that starts with "↑/↓ Navigate".
import type { Choice, Prompt, ScreenState } from './screen.mts'

const HINT = /^\s*↑\/↓ Navigate\b/
/** The slash command menu has the same hint, but is no prompt. */
const MENU = /tab Complete/
const RULE = /^[─━]{20,}\s*$/
const CHOICE = /^(>| ) (\S.*)$/
const NUM = /^(\d{1,2})\.\s+(.*)$/
const BOX = /^\[([ xX✓✔])\]\s*(.*)$/
const FOOT = /\b(auto|plan|accept-edits|default)\s+·\s+(.+?)\s+·\s+(low|medium|high|xhigh|max)\s*$/

export function readAgyScreen(raw: string[]): ScreenState {
  const lines = raw.map((l) => l.replace(/\s+$/, ''))
  let end = lines.length
  while (end > 0 && !lines[end - 1].trim()) end--
  let working: string | null = null
  let mode: string | null = null
  let effort: string | null = null
  for (const l of lines.slice(Math.max(0, end - 4), end)) {
    if (/^esc to cancel\b/.test(l.trim())) working = 'Working'
    const f = l.match(FOOT)
    if (f) {
      mode = f[1] === 'accept-edits' ? 'accept edits' : f[1]
      effort = f[3]
    }
  }
  return { working, mode, effort, prompt: readPrompt(lines, end) }
}

function readPrompt(lines: string[], end: number): Prompt | null {
  // The hint is the last thing of the prompt; the status line may print a line or two under it.
  let foot = -1
  for (let k = end - 1, seen = 0; k >= 0 && seen < 4; k--) {
    if (!lines[k].trim()) continue
    seen++
    if (HINT.test(lines[k]) && !MENU.test(lines[k])) {
      foot = k
      break
    }
  }
  if (foot < 0) return null
  // The choices: the block of lines right above the hint.
  let k = foot - 1
  while (k >= 0 && !lines[k].trim()) k--
  const block: string[] = []
  for (; k >= 0 && lines[k].trim(); k--) {
    if (!CHOICE.test(lines[k]) && !/^ {3,}\S/.test(lines[k])) break
    block.unshift(lines[k])
  }
  const choices: Choice[] = []
  let cursor = 0
  for (const l of block) {
    const m = l.match(CHOICE)
    // A long choice wraps onto lines indented under its text.
    if (!m || (/^ {3,}\S/.test(l) && choices.length)) {
      const last = choices[choices.length - 1]
      if (last) last.label = `${last.label} ${l.trim()}`
      continue
    }
    let label = m[2]
    let n: string | null = null
    const nm = label.match(NUM)
    if (nm) {
      n = nm[1]
      label = nm[2]
    }
    let checked: boolean | null = null
    const bx = label.match(BOX)
    if (bx) {
      checked = bx[1] !== ' '
      label = bx[2]
    }
    if (m[1] === '>') cursor = choices.length
    choices.push({ i: choices.length, label, n, desc: null, checked, other: /^Write-in\b/.test(label), submit: false })
  }
  if (choices.length < 2) return null
  const multi = choices.some((c) => c.checked !== null)
  // Several may be ticked: Enter sends them, there is no Submit line to pick.
  if (multi) choices.push({ i: choices.length, label: 'Submit', n: null, desc: null, checked: null, other: false, submit: true })

  // Above the choices: what it is about and the question, up to a rule with the title over it.
  let rule = k
  while (rule >= 0 && !RULE.test(lines[rule]) && k - rule < 40) rule--
  const ctx = lines.slice(Math.max(rule + 1, 0), k + 1)
  const qAt = ctx.findLastIndex((l) => /\?\s*$/.test(l))
  const question = qAt >= 0 ? ctx[qAt].trim().replace(/^Question \d+\/\d+:\s*/, '') : null
  const body = qAt >= 0 ? [...ctx.slice(0, qAt), ...ctx.slice(qAt + 1)] : ctx
  while (body.length && !body[0].trim()) body.shift()
  while (body.length && !body[body.length - 1].trim()) body.pop()
  const above = rule > 0 && RULE.test(lines[rule]) ? lines[rule - 1].trim() : ''
  const title = above && above.length < 40 ? above : null
  return { title, body, question, choices, cursor, multi }
}

const DOWN = '\x1b[B'
const UP = '\x1b[A'

function moveTo(p: Prompt, i: number): string[] {
  const d = i - p.cursor
  return Array.from({ length: Math.abs(d) }, () => (d > 0 ? DOWN : UP))
}

/**
 * The keys that pick a choice in agy: the arrows to it and Enter; Space ticks in a multi-select and Enter sends
 * the ticked ones. "Write-in..." takes the typed text after it is picked. Each entry is sent on its own.
 */
export function agyKeysFor(p: Prompt, c: Choice, text?: string): string[] {
  if (c.submit) return ['\r']
  if (c.other && text != null) return [...moveTo(p, c.i), '\r', text, '\r']
  if (p.multi) return [...moveTo(p, c.i), ' ']
  return [...moveTo(p, c.i), '\r']
}
