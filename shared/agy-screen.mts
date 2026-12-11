// Reads Antigravity CLI's terminal screen for a prompt that waits for me (command, edit or file creation
// permission, a question from ask_question, folder trust) and the keys that answer it. The same shapes as
// screen.mts, so the app draws agy prompts with the same cards. Tested against recorded screens.
//
// An agy prompt is a title line, a rule, what it is about, a question, the choices ("> " marks the cursor,
// numbered "1. " for permissions and questions, "[ ]" boxes when several may be ticked) and a hint line
// that starts with "↑/↓ Navigate".
//
// While it works, agy 1.5.29 draws a spinner line right above its input box: a braille frame and what it does
// ("Reading file...", "Running command... 4s"), or while it thinks the start of its thought.
import type { Choice, Prompt, ScreenState } from './screen.mts'

const HINT = /^\s*↑\/↓ Navigate\b/
/** The slash command menu has the same hint, but is no prompt. */
const MENU = /tab Complete/
const RULE = /^[─━]{20,}\s*$/
const CHOICE = /^(>| ) (\S.*)$/
const NUM = /^(\d{1,2})\.\s+(.*)$/
const BOX = /^\[([ xX✓✔])\]\s*(.*)$/
const FOOT = /\b(auto|plan|accept-edits|default)\s+·\s+(.+?)\s+·\s+(low|medium|high|xhigh|max)\s*$/
const SPIN = /^\s*[\u2801-\u28ff]\s+(\S.*)$/
/** A tip agy prints under the spinner line now and then. */
const TIP = /^\s*└\s/

export function readAgyScreen(raw: string[]): ScreenState {
  const lines = raw.map((l) => l.replace(/\s+$/, ''))
  let end = lines.length
  while (end > 0 && !lines[end - 1].trim()) end--
  // agy 1.5.26 had no spinner line, only "esc to cancel" under the input box.
  let working: string | null = readSpinner(lines, end)
  let mode: string | null = null
  let effort: string | null = null
  for (const l of lines.slice(Math.max(0, end - 4), end)) {
    if (/^esc to cancel\b/.test(l.trim())) working ??= 'Working'
    const f = l.match(FOOT)
    if (f) {
      mode = f[1] === 'accept-edits' ? 'accept edits' : f[1]
      effort = f[3]
    }
  }
  return { working, mode, effort, prompt: readPrompt(lines, end) }
}

/**
 * The spinner line above the input box, as the chat's working line reads Claude Code's: "Reading file…". A thought
 * becomes "Thinking… (the thought)", so the line says Thinking and keeps the thought behind its chevron. The seconds
 * agy counts are left out: the working line has its own clock.
 */
function readSpinner(lines: string[], end: number): string | null {
  // The input box: the last two rules on screen, with the prompt line between them.
  let box = -1
  for (let k = end - 1, rules = 0; k >= 0 && k >= end - 12; k--) {
    if (!RULE.test(lines[k])) continue
    if (++rules === 2) {
      box = k
      break
    }
  }
  let k = box - 1
  while (k >= 0 && (TIP.test(lines[k]) || !lines[k].trim())) k--
  const m = k >= 0 ? lines[k].match(SPIN) : null
  if (!m) return null
  const text = m[1]
    .replace(/\s+\d+(?:m\s*\d+)?s$/, '')
    .replace(/(?:\.{3}|…)$/, '')
    .trim()
  if (!text) return null
  return text.length <= 30 && text.split(/\s+/).length <= 3 ? `${text}…` : `Thinking… (${text}…)`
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
  // A choice longer than the screen runs on in the first column (1.5.29): the row above it is (nearly) full.
  const width = Math.max(0, ...lines.filter((l) => RULE.test(l)).map((l) => l.length))
  const runsOn = (j: number): boolean => j > 0 && width > 0 && lines[j - 1].length >= width * 0.8
  const block: { text: string; cut: boolean }[] = []
  for (; k >= 0 && lines[k].trim(); k--) {
    const choice = CHOICE.test(lines[k]) || /^ {3,}\S/.test(lines[k])
    if (!choice && !runsOn(k)) break
    block.unshift({ text: lines[k], cut: !choice })
  }
  const choices: Choice[] = []
  let cursor = 0
  for (const [j, { text: l, cut }] of block.entries()) {
    const m = l.match(CHOICE)
    // A long choice wraps onto lines indented under its text, or (cut) onto the next row; agy breaks a path after
    // a hyphen or slash, and that goes on without a space.
    if (cut || !m || (/^ {3,}\S/.test(l) && choices.length)) {
      const last = choices[choices.length - 1]
      const glue = cut && j > 0 && /[-/]$/.test(block[j - 1].text) ? '' : ' '
      if (last) last.label = `${last.label}${glue}${l.trim()}`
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
