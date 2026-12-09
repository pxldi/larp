// A CI job's log: cleaned of what each forge adds around the lines, split into coloured spans for the log view,
// searched for the first error, and cut down to a quote for the session.

/** GitHub puts a timestamp before every line; logs start with a byte order mark. */
const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/
/** GitLab's collapsible sections: `section_start:<time>:<name>[options]\r\e[0K`. */
const SECTION = /\x1b\[0K|section_(?:start|end):\d+:[A-Za-z0-9_.-]+(?:\[[^\]]*\])?\r?/g
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g

/**
 * The log as lines, the way a terminal would show them: no timestamps or section markers, and of a line that
 * redraws itself with \r (a progress bar) only what is left at the end. ANSI colours stay in.
 */
export function logLines(raw: string): string[] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines.map((l) => {
    let line = l.replace(STAMP, '').replace(SECTION, '')
    if (line.includes('\r')) {
      const parts = line.split('\r').filter((p) => p !== '')
      line = parts[parts.length - 1] ?? ''
    }
    return line
  })
}

export const stripAnsi = (s: string): string => s.replace(ANSI, '')

export interface Span {
  text: string
  /** A colour of the 16-colour palette (0-15), or a CSS colour for 256 and true colour. */
  fg?: number | string
  bg?: number | string
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
}

/** The xterm 256-colour palette above 15: a 6×6×6 cube, then 24 greys. */
function color256(n: number): number | string {
  if (n < 16) return n
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return `rgb(${v},${v},${v})`
  }
  const c = n - 16
  const lv = (x: number): number => (x ? 55 + x * 40 : 0)
  return `rgb(${lv(Math.floor(c / 36))},${lv(Math.floor(c / 6) % 6)},${lv(c % 6)})`
}

/** One line split where its SGR codes change the look. Other escape codes are dropped. */
export function ansiSpans(line: string): Span[] {
  const out: Span[] = []
  let cur: Omit<Span, 'text'> = {}
  let last = 0
  const re = /\x1b\[([0-9;]*)m/g
  const push = (text: string): void => {
    const t = stripAnsi(text)
    if (t) out.push({ text: t, ...cur })
  }
  for (let m = re.exec(line); m; m = re.exec(line)) {
    push(line.slice(last, m.index))
    last = re.lastIndex
    const codes = m[1] === '' ? [0] : m[1].split(';').map((x) => Number(x) || 0)
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]
      if (c === 0) cur = {}
      else if (c === 1) cur = { ...cur, bold: true }
      else if (c === 2) cur = { ...cur, dim: true }
      else if (c === 3) cur = { ...cur, italic: true }
      else if (c === 4) cur = { ...cur, underline: true }
      else if (c === 22) cur = { ...cur, bold: false, dim: false }
      else if (c === 23) cur = { ...cur, italic: false }
      else if (c === 24) cur = { ...cur, underline: false }
      else if (c >= 30 && c <= 37) cur = { ...cur, fg: c - 30 }
      else if (c >= 90 && c <= 97) cur = { ...cur, fg: c - 90 + 8 }
      else if (c >= 40 && c <= 47) cur = { ...cur, bg: c - 40 }
      else if (c >= 100 && c <= 107) cur = { ...cur, bg: c - 100 + 8 }
      else if (c === 39) cur = { ...cur, fg: undefined }
      else if (c === 49) cur = { ...cur, bg: undefined }
      else if ((c === 38 || c === 48) && codes[i + 1] === 5) {
        cur = { ...cur, [c === 38 ? 'fg' : 'bg']: color256(codes[i + 2] ?? 0) }
        i += 2
      } else if ((c === 38 || c === 48) && codes[i + 1] === 2) {
        cur = { ...cur, [c === 38 ? 'fg' : 'bg']: `rgb(${codes[i + 2] ?? 0},${codes[i + 3] ?? 0},${codes[i + 4] ?? 0})` }
        i += 4
      }
    }
    for (const k of Object.keys(cur) as (keyof typeof cur)[]) if (cur[k] === undefined || cur[k] === false) delete cur[k]
  }
  push(line.slice(last))
  return out
}

/** Lines the runner writes at the end of every failed job: an error only when nothing else says one. */
const CLOSING = /^(?:##\[error\]Process completed with exit code \d+|ERROR: Job failed\b|Cleaning up project directory|Error: Process completed with exit code \d+)/
const ERROR =
  /##\[error\]|(?:^|[\s[(])(?:error|ERROR|Error)(?:\[[^\]]*\])?(?::|\s{2}|$)|\berror [A-Z]{1,5}\d+\b|\bERR!|(?:^|\s)FAIL(?:ED)?\b|\bfailed\b|Traceback \(most recent call last\)|^panic:|\bAssertionError\b|^not ok \d+|^\s*[×✗✖]\s|\bfatal:/

/** Whether a line (without ANSI) reads as an error. "0 errors" and the like do not. */
export function isErrorLine(line: string): boolean {
  if (/\b0 (?:errors?|failed|failures?)\b/i.test(line) && !/##\[error\]/.test(line)) return false
  return ERROR.test(line)
}

/** The first line that reads as an error; the runner's closing line only when there is no other. -1 for none. */
export function firstError(lines: string[]): number {
  let closing = -1
  for (let i = 0; i < lines.length; i++) {
    const l = stripAnsi(lines[i])
    if (CLOSING.test(l.trim())) {
      if (closing < 0) closing = i
      continue
    }
    if (isErrorLine(l)) return i
  }
  return closing
}

export interface Trimmed {
  lines: string[]
  /** The index in the full log of the first line kept. */
  from: number
  /** Lines left out, between the part around the error and the end. */
  gap: number
  /** Where in `lines` the gap is (the first line after it), or -1. */
  gapAt: number
  /** The kept line that is the first error, or -1. */
  error: number
}

/**
 * At most `max` lines of a failed job's log for the session (ANSI stripped). With an error: from a few lines
 * before it to the end when that fits; else the part around the error, a gap, and the log's last lines, where
 * the runner says how the job ended. Without one: the last lines.
 */
export function trimLog(all: string[], max = 80): Trimmed {
  const lines = all.map(stripAnsi)
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  const err = firstError(lines)
  if (lines.length <= max) return { lines, from: 0, gap: 0, gapAt: -1, error: err }
  if (err < 0) return { lines: lines.slice(-max), from: lines.length - max, gap: 0, gapAt: -1, error: -1 }
  const before = 8
  const start = Math.max(0, err - before)
  if (lines.length - start <= max) {
    const from = lines.length - max
    return { lines: lines.slice(from), from, gap: 0, gapAt: -1, error: err - from }
  }
  const tail = Math.floor(max / 4)
  const head = max - tail
  return { lines: [...lines.slice(start, start + head), ...lines.slice(-tail)], from: start, gap: lines.length - tail - (start + head), gapAt: head, error: err - start }
}

/** A fence longer than any run of backticks in the text, so the log cannot close it. */
export function fenceFor(text: string): string {
  let n = 3
  for (const m of text.matchAll(/`{3,}/g)) n = Math.max(n, m[0].length + 1)
  return '`'.repeat(n)
}

/**
 * The quote "Send to session" puts in the composer: which job failed where, then the trimmed log in a fence.
 * Sent raw: a blockquote would break the fence.
 */
export function jobQuote(o: {
  job: { name: string; stage: string; url: string }
  pipeline: { number: number | null; id: number }
  project: string
  branch: string | null
  log: string[]
  max?: number
}): { text: string; label: string } {
  const t = trimLog(o.log, o.max ?? 80)
  const body = t.gap ? [...t.lines.slice(0, t.gapAt), `… ${t.gap} lines left out …`, ...t.lines.slice(t.gapAt)] : t.lines
  const text = body.join('\n')
  const fence = fenceFor(text)
  const where = [o.job.stage && `stage ${o.job.stage}`, `pipeline #${o.pipeline.number ?? o.pipeline.id}`, o.branch && `branch ${o.branch}`, o.project].filter(Boolean).join(', ')
  const head = `CI job ${o.job.name} failed (${where}): ${o.job.url}`
  return { text: `${head}\n\n${fence}text\n${text}\n${fence}`, label: `CI · ${o.job.name} failed` }
}

/** Every match of `q` in the lines, case-insensitive, as line index and start. */
export function findAll(lines: string[], q: string): { line: number; at: number }[] {
  const needle = q.toLowerCase()
  if (!needle) return []
  const out: { line: number; at: number }[] = []
  lines.forEach((l, i) => {
    const h = l.toLowerCase()
    for (let at = h.indexOf(needle); at >= 0; at = h.indexOf(needle, at + needle.length)) out.push({ line: i, at })
  })
  return out
}
