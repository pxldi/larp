// Reads Claude Code's terminal screen for what the chat view needs and the transcript does not have:
// the spinner line, the permission mode, and a prompt that waits for me (permission, question, plan,
// folder trust) with its choices. The app uses it for the chat, the daemon to tell what a session waits for.
// Pure functions, tested against recorded screens in test/fixtures.
import type { PromptKind } from './prompt-kind.mts'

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
  /**
   * Rows of a prompt taller than the screen that Claude Code scrolled off the top ("↑ 29 more lines"). With
   * more than one, the title is gone too and `title` is a guess ("Bash command", "Permission").
   */
  hidden?: number
  /** Why Claude Code asks, from the box above the question (a safety check, auto mode's limit, an ask rule). */
  reason?: string | null
  /**
   * Claude Code's own deadline in auto mode: it refuses the request when nobody answers in time. `ms` is what
   * was left when the screen was read; `about` when the screen rounds it ("about 2 minutes").
   */
  autoBlock?: { ms: number; about: boolean } | null
  /** What it asks for, when the agent says so; unset, promptKind reads it off the title and choices. */
  kind?: PromptKind
  /** Who asks, as Claude Code names it after "from": "the general-purpose agent", "a subagent", "a workflow" … */
  from?: string | null
  /** The head of the prompt is off screen: `title` is a guess and `body` starts part way into the command. */
  cut?: boolean
}

export interface ScreenState {
  /** Claude's spinner line ("Channeling… (3s · ↓ 18 tokens)"), while it works. */
  working: string | null
  /** Permission mode from the footer: "manual", "auto", "plan", "accept edits" … */
  mode: string | null
  /** Reasoning effort shown above the input ("◐ medium · /effort"). */
  effort: string | null
  prompt: Prompt | null
  /** A settings dialog with switches and selects ("Teach auto mode about your environment?"). */
  form?: Form | null
  /** A dialog the reader does not know, recognised by its key hints only: LARP shows its text and the terminal. */
  dialog?: Dialog | null
}

/**
 * One row of a settings dialog. toggle: "on"/"off", space flips it. select: one value of several, ←/→ step through
 * them (Claude Code draws "‹ Mixed ›" while the row has the cursor). action: a row without a value ("Continue").
 */
export interface FormRow {
  i: number
  label: string
  value: string | null
  control: 'toggle' | 'select' | 'action'
}

export interface Form {
  title: string | null
  body: string[]
  rows: FormRow[]
  cursor: number
}

export interface Dialog {
  title: string | null
  /** Its text as the screen shows it, without the title and the hint row. */
  body: string[]
  /** Claude Code's key hints ("enter to confirm · esc to cancel"). */
  hint: string
}

/** Any dialog is up: text typed into the session would land in it, and an Enter would answer it. */
export const modalUp = (st: ScreenState): boolean => !!(st.prompt || st.form || st.dialog)

const SPIN = /^\s*[·✻✽✶✳✢*✦⏺]\s+([A-Z][\w-]*….*)$/
// A hint row too long for the screen is cut at the end, so "Esc to cancel" may be gone where a permission prompt
// also offers amending or stopping background agents. Claude Code 2.1.341 writes the key names in lower case
// ("enter to confirm · esc to cancel"); earlier versions capitalize them, so the dialog texts match in any case.
const HINT = /Esc to cancel|Enter to (?:confirm|select|submit)|Space to toggle|to navigate|^\s*Tab to amend\b|to stop background agents/i
const RULE = /^[─━▔]{20,}\s*$/
const DASHED = /^\s*╌{10,}\s*$/
const EFFORT = /[○◔◑◕●◐◒◓]\s+(low|medium|high|xhigh|max|ultracode)\s+·\s+\/effort/
const MODE = /(?:⏵⏵|⏸)\s+([a-z][a-z ]*?)(?: mode)? on\b/
const NUM = /^(\d{1,2})[.)]\s+(.*)$/
const BOX = /^\s*[│┃]\s?|\s?[│┃]\s*$/g
/** A reason box has a bar on the left only; a dialog drawn in a full frame has one on both sides. */
const REASON = /^\s*[│┃]\s/
const RIGHT_BAR = /[│┃]\s*$/
/** A prompt taller than its space says how much is above, in a free row near its end. */
const SCROLL = /^\s*↑\s*(\d+)\s+more\s+lines?\b/i
const BLOCK = /^\s*⚠\s*Claude Code will automatically block this request\b/i
const BLOCK_IN = /block this request in (?:(\d+):(\d{2})|about (\d+) (minute|second)s?)\b/i
/** "· from the general-purpose agent", beside the title or on its own row under it. */
const FROM = /(?:^|\s)·\s+from\s+((?:the|a|an)\s.+)$/i
// "ctrl+x ctrl+k twice to stop background agents", possibly cut at the end of the row.
const BACKGROUND = /\b(?:twice|again) to st/i

const indent = (l: string): number => l.length - l.trimStart().length

export function readScreen(raw: string[]): ScreenState {
  const lines = raw.map((l) => l.replace(BOX, '').replace(/\s+$/, ''))
  // Rows the reader treats apart: the reason box, and the scroll note that takes a free row inside the prompt.
  const boxed = raw.map((l) => REASON.test(l) && !RIGHT_BAR.test(l))
  const scroll = lines.map((l) => Number(l.match(SCROLL)?.[1] ?? 0))
  for (let k = 0; k < lines.length; k++) if (scroll[k]) lines[k] = ''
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
  const prompt = readPrompt(lines, end, boxed, scroll)
  const form = prompt ? null : readForm(lines, end)
  const dialog = prompt || form ? null : readDialog(lines, end)
  return { working, mode, effort, prompt, form, dialog }
}

/** The row with a dialog's key hints, as the last (or almost last) thing on screen; -1 when there is none. */
function footOf(lines: string[], end: number, hint: (l: string) => boolean): number {
  for (let k = end - 1, seen = 0; k >= 0 && seen < 2; k--) {
    if (!lines[k].trim()) continue
    seen++
    if (hint(lines[k])) return k
  }
  return -1
}

/** The first row of a dialog: the one under the rule above its hints, or the top of the screen. */
function topOf(lines: string[], foot: number): number {
  let top = foot - 1
  while (top >= 0 && !RULE.test(lines[top])) top--
  return top + 1
}

/** A dialog's text above its rows: the first line is its title, the rest its body, without their shared indent. */
function headText(lines: string[]): { title: string | null; body: string[] } {
  const rows = lines.slice()
  while (rows.length && !rows[0].trim()) rows.shift()
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop()
  const cut = Math.min(...rows.filter((l) => l.trim()).map(indent), 99)
  const text = rows.map((l) => l.slice(Math.min(cut, indent(l))))
  const title = text.length ? text.shift()!.trim() : null
  while (text.length && !text[0].trim()) text.shift()
  return { title, body: text.filter((l, k) => l.trim() || (k > 0 && text[k - 1].trim())) }
}

/** "Also scan shell history     on", "How you use Claude here     ‹ Mixed ›": a label, two spaces or more, a value. */
const FORM_ROW = /^(.*?\S)\s{2,}(?:‹\s*(.*?)\s*›|(\S.*))$/

/**
 * A settings dialog: rows of label and value under one cursor, with blank rows between groups, and action rows
 * without a value. Claude Code 2.1.345 draws the auto mode setup this way. The prompt reader stops at the blank
 * row before "Continue", so it finds too few choices and leaves the screen to this one.
 */
function readForm(lines: string[], end: number): Form | null {
  const foot = footOf(lines, end, (l) => HINT.test(l) || /←\/→ to adjust/i.test(l))
  if (foot < 0) return null
  const top = topOf(lines, foot)
  const cur = lines.slice(top, foot).findLastIndex((l) => /^\s*❯(\s|$)/.test(l))
  if (cur < 0) return null
  const cursorAt = top + cur
  const itemCol = indent(lines[cursorAt]) + 2
  const at: number[] = []
  for (let k = foot - 1; k >= top; k--) {
    const l = lines[k]
    if (!l.trim()) continue
    if (k === cursorAt || indent(l) === itemCol) at.unshift(k)
    else break
  }
  if (at.length < 2) return null
  const rows: FormRow[] = at.map((k, i) => {
    const text = k === cursorAt ? lines[k].replace(/^\s*❯\s?/, '').trim() : lines[k].trim()
    const m = text.match(FORM_ROW)
    if (!m) return { i, label: text, value: null, control: 'action' as const }
    const value = (m[2] ?? m[3]).trim()
    return { i, label: m[1], value, control: /^(on|off)$/i.test(value) ? ('toggle' as const) : ('select' as const) }
  })
  if (!rows.some((r) => r.control !== 'action')) return null
  const { title, body } = headText(lines.slice(top, at[0]))
  return { title, body, rows, cursor: at.indexOf(cursorAt) }
}

// A key hint as dialogs write it ("esc to cancel", "enter to confirm", "↑/↓ to navigate"), but not the prompt's
// own footer: "esc to interrupt" while Claude works, "shift+tab to cycle" and "? for shortcuts" under the input.
const DIALOG_HINT = /\b(?:esc|enter|space|return)\s+to\s+[a-z]|[↑↓←→]\/[↑↓←→]\s+to\s/i
const NOT_DIALOG = /\bto interrupt\b|shift\+tab to cycle|\? for shortcuts/i

/**
 * A dialog nobody taught the reader: key hints at the bottom of the screen and no input box above them. LARP
 * cannot answer it, but it must not type into it either; the chat shows its text and offers the terminal.
 */
function readDialog(lines: string[], end: number): Dialog | null {
  const foot = footOf(lines, end, (l) => (DIALOG_HINT.test(l) || HINT.test(l)) && !NOT_DIALOG.test(l) && !MODE.test(l))
  if (foot < 0) return null
  // The input box (a rule, the "❯" row, a rule) is not drawn while a dialog is up.
  for (let k = Math.max(0, foot - 12); k < foot; k++) if (RULE.test(lines[k]) && /^❯(\s|$)/.test(lines[k + 1] ?? '')) return null
  const top = Math.max(topOf(lines, foot), foot - 30)
  const { title, body } = headText(lines.slice(top, foot))
  return { title, body, hint: lines[foot].trim() }
}

function readPrompt(lines: string[], end: number, boxed: boolean[], scroll: number[]): Prompt | null {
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

  // Everything between the rule and the first choice says what this is about. The reason box and the
  // countdown are read apart from it.
  const firstAt = rows.length ? rows[0].at : cursorAt
  const ctx: string[] = []
  const reason: string[] = []
  let block = ''
  let dashed = false
  for (let k = top; k < firstAt; k++) {
    const l = lines[k]
    if (boxed[k]) {
      reason.push(l.trim())
      continue
    }
    if (BLOCK.test(l)) {
      // The countdown wraps on a narrow screen ("… block this request" / "in 1:36, to avoid …").
      block = l.trim()
      while (k + 1 < firstAt && lines[k + 1].trim() && !boxed[k + 1] && !/unattended session/.test(block)) block += ` ${lines[++k].trim()}`
      continue
    }
    if (DASHED.test(l)) dashed = true
    ctx.push(DASHED.test(l) ? '' : l.replace(/^\s/, ''))
  }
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
  // A prompt taller than the screen loses its top rows, title first. Without a rule on screen and with more
  // than the rule scrolled away, the first row is part of the command, not a heading.
  const hidden = Math.max(0, ...scroll.slice(top, foot + 1))
  const cut = top === 0 && hidden > 1
  let title: string | null
  if (cut) title = dashed && question === 'Do you want to proceed?' ? 'Bash command' : 'Permission'
  // A lone short line ("Ask · Color", "Bash command") is a heading, not content.
  else title = text.length > 1 || (text.length === 1 && text[0].length < 60) ? text.shift()!.trim() : null
  let from: string | null = null
  const fm = title?.match(FROM)
  if (title && fm) {
    from = fm[1]
    title = title.slice(0, fm.index).trim()
  } else if (title && text.length && /^·\s/.test(text[0].trim())) {
    // A title too long to have it beside puts it on its own row.
    from = text[0].trim().match(FROM)?.[1] ?? null
    if (from) text.shift()
  }
  // An agent in the background adds its stop key to the hints, the one sign left when the title is cut.
  if (!from && BACKGROUND.test(lines[foot])) from = 'a background agent'
  while (text.length && !text[0].trim()) text.shift()
  const body = text.filter((l, k) => l.trim() || (k > 0 && text[k - 1].trim()))
  const bm = block.match(BLOCK_IN)
  const autoBlock = !bm
    ? null
    : bm[1]
      ? { ms: (Number(bm[1]) * 60 + Number(bm[2])) * 1000, about: false }
      : { ms: Number(bm[3]) * (bm[4].toLowerCase() === 'minute' ? 60_000 : 1000), about: true }
  return { title, body, question, choices, cursor, multi, hidden, cut, reason: reason.join(' ') || null, autoBlock, from }
}

/**
 * What a prompt is about in one line, for the session list and notes. The command's first row says that, unless
 * the head of the command is off screen: a row from the middle of a script says less than the reason Claude Code
 * gives for asking.
 */
export function promptDetail(p: Prompt): string | null {
  const first = p.body.find((l) => l.trim())?.trim() ?? null
  return (p.cut ? (p.reason ?? first) : (first ?? p.reason ?? null))?.slice(0, 160) ?? null
}

/**
 * Claude Code's deadline as a point in time. Its countdown ticks on screen every second; a reading close to the
 * last deadline keeps that one, so the session does not change with every tick. A reading further off (Claude Code
 * starts the wait again after another dialog) replaces it.
 */
export function deadline(
  p: Prompt,
  prev: { at: number; about: boolean } | null | undefined,
  now = Date.now()
): { at: number; about: boolean } | null {
  if (!p.autoBlock) return null
  const at = now + p.autoBlock.ms
  const slack = p.autoBlock.about ? 60_000 : 3000
  return prev && prev.about === p.autoBlock.about && Math.abs(prev.at - at) < slack ? prev : { at, about: p.autoBlock.about }
}

/** "1:36" from milliseconds, as Claude Code shows its countdown. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const DOWN = '\x1b[B'
const UP = '\x1b[A'

function moveTo(p: Prompt, i: number): string[] {
  const d = i - p.cursor
  return Array.from({ length: Math.abs(d) }, () => (d > 0 ? DOWN : UP))
}

/**
 * The keys for one row of a settings dialog: the arrows to it, then Space (a switch), Enter (an action) or one
 * step of a select (`step` 1 is →, -1 is ←). A select's choices are not on the screen, so the caller steps and
 * reads the screen again until the value it wants shows.
 */
export function formKeys(f: Form, r: FormRow, step: 1 | -1 = 1): string[] {
  const d = r.i - f.cursor
  const move = Array.from({ length: Math.abs(d) }, () => (d > 0 ? DOWN : UP))
  if (r.control === 'toggle') return [...move, ' ']
  if (r.control === 'action') return [...move, '\r']
  return [...move, step > 0 ? '\x1b[C' : '\x1b[D']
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
