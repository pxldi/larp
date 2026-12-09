// Reads Claude Code's terminal screen for what the chat view needs and the transcript does not have:
// the spinner line, the permission mode, and a prompt that waits for me (permission, question, plan,
// folder trust) with its choices. The app uses it for the chat, the daemon to tell what a session waits for.
// Pure functions, tested against recorded screens in test/fixtures.

export interface Choice {
  /** Position in the list, 0-based (the cursor moves over these). */
  i: number
  label: string
  /** The number Claude Code shows in front ("1"), if any; a digit key picks it directly. */
  n: string | null
  desc: string | null
  /** Multi-select: whether it is ticked. */
  checked: boolean | null
  /** "Type something else": the composer text becomes the answer. */
  other: boolean
  /** Multi-select: the line that sends the ticked ones. */
  submit: boolean
}

export interface Prompt {
  title: string | null
  /** What the prompt is about (command, file preview, plan), as screen lines. */
  body: string[]
  question: string | null
  choices: Choice[]
  cursor: number
  multi: boolean
}

export interface ScreenState {
  /** Claude's spinner line ("Channeling… (3s · ↓ 18 tokens)"), while it works. */
  working: string | null
  /** Permission mode from the footer: "manual", "auto", "plan", "accept edits" … */
  mode: string | null
  /** Reasoning effort shown above the input ("◐ medium · /effort"). */
  effort: string | null
  prompt: Prompt | null
}

const SPIN = /^\s*[·✻✽✶✳✢*✦⏺]\s+([A-Z][\w-]*….*)$/
const HINT = /Esc to cancel|Enter to (?:confirm|select|submit)|Space to toggle|to navigate/
const RULE = /^[─━▔]{20,}\s*$/
const DASHED = /^\s*╌{10,}\s*$/
const EFFORT = /[○◔◑◕●◐◒◓]\s+(low|medium|high|xhigh|max|ultracode)\s+·\s+\/effort/
const MODE = /(?:⏵⏵|⏸)\s+([a-z][a-z ]*?)(?: mode)? on\b/
const NUM = /^(\d{1,2})[.)]\s+(.*)$/
const BOX = /^\s*[│┃]\s?|\s?[│┃]\s*$/g

const indent = (l: string): number => l.length - l.trimStart().length

export function readScreen(raw: string[]): ScreenState {
  const lines = raw.map((l) => l.replace(BOX, '').replace(/\s+$/, ''))
  let end = lines.length
  while (end > 0 && !lines[end - 1].trim()) end--

  let working: string | null = null
  let mode: string | null = null
  let effort: string | null = null
  for (const l of lines.slice(Math.max(0, end - 40), end)) {
    const m = l.match(SPIN)
    if (m) working = m[1].trim()
    const md = l.match(MODE)
    if (md) mode = md[1]
    const ef = l.match(EFFORT)
    if (ef) effort = ef[1]
  }
  return { working, mode, effort, prompt: readPrompt(lines, end) }
}

function readPrompt(lines: string[], end: number): Prompt | null {
  // A prompt that waits for me ends with its key hints, as the last (or almost last) thing on screen.
  let foot = -1
  for (let k = end - 1, seen = 0; k >= 0 && seen < 2; k--) {
    if (!lines[k].trim()) continue
    seen++
    if (HINT.test(lines[k])) {
      foot = k
      break
    }
  }
  if (foot < 0) return null
  let top = foot - 1
  while (top >= 0 && !RULE.test(lines[top])) top--
  top++

  const cur = lines.slice(top, foot).findLastIndex((l) => /^\s*❯(\s|$)/.test(l))
  if (cur < 0) return null
  const cursorAt = top + cur
  const itemCol = indent(lines[cursorAt]) + 2
  const multi = lines.slice(top, foot).some((l) => /^\s*(?:❯\s*)?(?:\d{1,2}[.)]\s+)?\[[ ✔✓x×]\]/.test(l))

  // Walk up from the hints: items sit at the column after "❯ ", their descriptions deeper.
  type Row = { at: number; text: string; item: boolean }
  const rows: Row[] = []
  let k = foot - 1
  while (k >= top && !lines[k].trim()) k--
  for (; k >= top; k--) {
    const l = lines[k]
    if (!l.trim()) {
      if (rows.length) break
      continue
    }
    const isCursor = k === cursorAt
    const col = indent(l)
    const text = isCursor ? l.replace(/^\s*❯\s?/, '').replace(/^\s+/, '') : l.trim()
    if (multi && text === 'Submit') rows.unshift({ at: k, text, item: true })
    else if (isCursor || col === itemCol) rows.unshift({ at: k, text, item: true })
    else if (col > itemCol) rows.unshift({ at: k, text, item: false })
    else break
  }
  const choices: Choice[] = []
  let cursor = 0
  for (const r of rows) {
    if (!r.item) {
      const last = choices[choices.length - 1]
      if (last) last.desc = last.desc ? `${last.desc} ${r.text}` : r.text
      continue
    }
    let label = r.text
    let n: string | null = null
    const nm = label.match(NUM)
    if (nm) {
      n = nm[1]
      label = nm[2]
    }
    let checked: boolean | null = null
    const cb = label.match(/^\[([ ✔✓x×])\]\s*(.*)$/)
    if (cb) {
      checked = cb[1] !== ' '
      label = cb[2]
    }
    if (r.at === cursorAt) cursor = choices.length
    choices.push({
      i: choices.length,
      label,
      n,
      desc: null,
      checked,
      other: /^Type something/i.test(label),
      submit: multi && label === 'Submit'
    })
  }
  if (choices.length < 2 && !choices.some((c) => c.submit)) return null

  // Everything between the rule and the first choice says what this is about.
  const firstAt = rows.length ? rows[0].at : cursorAt
  const ctx = lines
    .slice(top, firstAt)
    .map((l) => (DASHED.test(l) ? '' : l.replace(/^\s/, '')))
  while (ctx.length && !ctx[0].trim()) ctx.shift()
  while (ctx.length && !ctx[ctx.length - 1].trim()) ctx.pop()
  const minIndent = Math.min(...ctx.filter((l) => l.trim()).map(indent), 99)
  const text = ctx.map((l) => l.slice(minIndent))
  let question: string | null = null
  if (text.length && /\?\s*(\(.*\))?$/.test(text[text.length - 1])) {
    const q = [text.pop()!]
    // A long question wraps: lines above it at the same indent, not ending a sentence, belong to it.
    while (text.length > 1 && text[text.length - 1].trim().length > 40 && indent(text[text.length - 1]) === indent(q[0]) && !/[.:!?]\s*$/.test(text[text.length - 1]))
      q.unshift(text.pop()!)
    question = q.map((l) => l.trim()).join(' ')
  }
  while (text.length && !text[text.length - 1].trim()) text.pop()
  // A lone short line ("Ask · Color", "Bash command") is a heading, not content.
  const title = text.length > 1 || (text.length === 1 && text[0].length < 60) ? text.shift()!.trim() : null
  while (text.length && !text[0].trim()) text.shift()
  const body = text.filter((l, k) => l.trim() || (k > 0 && text[k - 1].trim()))
  return { title, body, question, choices, cursor, multi }
}

const DOWN = '\x1b[B'
const UP = '\x1b[A'

function moveTo(p: Prompt, i: number): string[] {
  const d = i - p.cursor
  return Array.from({ length: Math.abs(d) }, () => (d > 0 ? DOWN : UP))
}

/**
 * The keys that pick a choice: a digit where Claude Code takes one, otherwise the arrows to it and Enter
 * (or Space, which ticks in a multi-select). Free text for "Type something else" goes in before the Enter.
 * Each entry is sent on its own, a moment apart.
 */
export function keysFor(p: Prompt, c: Choice, text?: string): string[] {
  if (c.other && text != null) return [...moveTo(p, c.i), text, '\r']
  if (c.n && !c.other) return [c.n]
  if (p.multi && !c.submit) return [...moveTo(p, c.i), ' ']
  return [...moveTo(p, c.i), '\r']
}
