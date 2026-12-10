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
const RULE_END = /[─━]{12,}$/
const PROMPT = /^❯(?:\s|$)/
/** A long prompt shows its end only; its top rule then says "↑ 26 more". */
const MORE = /^[─━]{3,}\s*↑\s*\d+\s+more\b/
const METER = /\s*[▁▂▃▄▅▆▇█]$/

/**
 * The prompt box: the last pair of rules with the ❯ line, or a scrolled prompt, between them. An audio library
 * error printed into the screen can cover the start of the bottom rule ("ALSA lib … Unknown PCM default────"),
 * so a bottom rule only has to end in rule characters.
 */
function findBox(lines: string[]): { top: number; end: number } | null {
  for (let top = lines.length - 2; top >= 0; top--) {
    if (!RULE.test(lines[top]) || !(PROMPT.test(lines[top + 1] ?? '') || MORE.test(lines[top]))) continue
    for (let end = top + 2; end < lines.length; end++) if (RULE.test(lines[end]) || RULE_END.test(lines[end])) return { top, end }
  }
  return null
}

export function readVoice(raw: string[]): VoiceScreen {
  const lines = raw.map((l) => l.replace(/\s+$/, ''))
  const b = findBox(lines)
  if (!b) return { box: false, state: null, note: null, words: null }
  const { top, end } = b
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
  // Claude Code's own message comes a few seconds later, if at all; ALSA's lines say it at once.
  if (raw.some((l) => ALSA.test(l))) return NO_MIC
  return null
}

/** ALSA could not open the input (no sound card, no default device, PipeWire's ALSA plugin missing). */
const ALSA = /ALSA lib [^:]*:\d+:\(snd_pcm_open|cannot find card|Unknown PCM default/
export const NO_MIC = 'No microphone: Claude Code could not open an audio input. Check that a microphone is connected and set as the input device.'

/**
 * The text in Claude Code's prompt box, or '' when it is empty. Read off a screen without dim text: an empty
 * box shows a dim suggestion ("Try …"). A long prompt scrolled in the box counts as text.
 */
export function promptText(raw: string[]): string {
  const lines = raw.map((l) => l.replace(/\s+$/, ''))
  const b = findBox(lines)
  if (!b) return ''
  if (MORE.test(lines[b.top])) return '…'
  return lines
    .slice(b.top + 1, b.end)
    .map((l, i) => (i === 0 ? l.replace(PROMPT, '') : l.slice(2)))
    .join('\n')
    .trim()
}

/** Text into a textarea's value at its cursor (over a selection), a space either side where words would touch. */
export function insertAt(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const a = value.slice(0, start)
  const b = value.slice(end)
  const pre = a && !/\s$/.test(a) ? ' ' : ''
  const post = b && !/^\s/.test(b) ? ' ' : ''
  return { value: a + pre + text + post + b, caret: (a + pre + text).length }
}
