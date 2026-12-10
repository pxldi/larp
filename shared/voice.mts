// Dictation through Claude Code's own voice mode, read off its screen. In hold mode Claude Code shows
// "listening…" on the row above its prompt box while Space is held, the words so far in the prompt box with a
// level meter after them, then "Transcribing…" once Space is let go. Errors and "No audio detected …" take
// the same row. Shapes as Claude Code 2.1.341 draws them.

export type VoiceState = 'listening' | 'transcribing'

export interface VoiceScreen {
  /** The prompt box is on screen (no dialog in its place). */
  box: boolean
  state: VoiceState | null
  /** What the row above the prompt box says when it is not dictation (an error, a hint), or null. */
  note: string | null
  /** The words so far while dictating, from the prompt box (its first lines may be scrolled away). */
  words: string | null
}

const RULE = /^[─━]{3,}/
const PROMPT = /^❯(?:\s|$)/
/** A long prompt shows its end only; its top rule then says "↑ 26 more". */
const MORE = /^[─━]{3,}\s*↑\s*\d+\s+more\b/
const METER = /\s*[▁▂▃▄▅▆▇█]$/

export function readVoice(raw: string[]): VoiceScreen {
  const lines = raw.map((l) => l.replace(/\s+$/, ''))
  // The box: the last pair of rules with the ❯ line, or a scrolled prompt, between them.
  const rules = lines.flatMap((l, i) => (RULE.test(l) ? [i] : []))
  let top = -1
  let end = -1
  for (let k = rules.length - 2; k >= 0; k--)
    if (rules[k + 1] > rules[k] + 1 && (PROMPT.test(lines[rules[k] + 1]) || MORE.test(lines[rules[k]]))) {
      top = rules[k]
      end = rules[k + 1]
      break
    }
  if (top < 0) return { box: false, state: null, note: null, words: null }
  const row = (lines[top - 1] ?? '').trim()
  const state: VoiceState | null = row === 'listening…' ? 'listening' : row === 'Transcribing…' ? 'transcribing' : null
  // The box wraps between words, so its lines join with a space; a cut word comes out with a space in it.
  const words = state
    ? lines
        .slice(top + 1, end)
        .map((l) => l.slice(2).trim())
        .join(' ')
        .replace(METER, '')
        .trim()
    : null
  return { box: true, state, note: state ? null : row || null, words }
}

/**
 * What Claude Code says about the microphone or voice mode anywhere on screen ("Voice input is failing repeatedly
 * and has been paused. …", "Voice mode needs a Claude.ai account. …", "No audio detected from microphone. …").
 * Needed apart from `note`: audio library errors print into the screen and can break the box's rules.
 */
export function voiceProblem(raw: string[]): string | null {
  for (const l of raw) {
    const m = l.match(/(Voice (?:mode|input) [^─]*|No audio detected[^─]*|Microphone access is denied[^─]*)/)
    if (m) return m[1].trim()
  }
  return null
}

/** Text into a textarea's value at its cursor (over a selection), a space either side where words would touch. */
export function insertAt(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const a = value.slice(0, start)
  const b = value.slice(end)
  const pre = a && !/\s$/.test(a) ? ' ' : ''
  const post = b && !/^\s/.test(b) ? ' ' : ''
  return { value: a + pre + text + post + b, caret: (a + pre + text).length }
}
