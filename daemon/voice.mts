// Dictation for the chat view through Claude Code's own voice mode. LARP's composer is not Claude Code's
// prompt, so the daemon plays the person holding Space in hold mode: Space repeats into the terminal while
// the mic button is on, Claude Code records and puts the words into its own prompt box, and once the
// button goes off the daemon takes them out of there (Ctrl+G, with an editor that hands the file to LARP).
// Tap mode would send the prompt by itself at three words, so it is hold mode with autoSubmit off.
import { chmod, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { STATE } from './state.mts'
import { readScreen } from '../shared/screen.mts'
import { readVoice } from '../shared/voice.mts'

/** Goes into every claude session's --settings. Dictation's language is the `language` setting's. */
export const VOICE_SETTINGS = { enabled: true, mode: 'hold', autoSubmit: false }

/**
 * Claude Code takes Space repeated every 100 ms or faster as held (every 200 ms goes in as typed spaces) and
 * ends the recording 200 ms after the last one. A real keyboard repeats every 33 ms.
 */
const REPEAT_MS = 50
/** A button left on. Claude Code's documented 10 minute stop did not come in hold mode (2.1.341 kept recording 10:40). */
const CAP_MS = 15 * 60_000
/** The app says `keep` every 2 s while the button is on; without it (window closed, reloaded) the daemon lets go. */
const KEEP_MS = 6000
/** After the last Space: until "listening…" and "Transcribing…" are gone (seen: 0.4 to 0.7 s). Stop and grab stay under the app's 10 s request timeout. */
const SETTLE_MS = 5000
const GRAB_MS = 3000

const editorPath = join(STATE, 'voice-editor.sh')

/**
 * Claude Code opens $VISUAL/$EDITOR for Ctrl+G and so do the commands it runs (git commit). This one hands
 * the prompt file to LARP only while LARP asks for it (the flag file exists) and only for Claude Code's own
 * prompt file; anything else goes to the person's own editor.
 */
const EDITOR = `#!/bin/sh
for f; do :; done
if [ -n "$LARP_VOICE_GRAB" ] && [ -e "$LARP_VOICE_GRAB" ]; then
  case "$f" in
    */claude-prompt-*.md) cp "$f" "$LARP_VOICE_GRAB.txt" && : > "$f"; rm -f "$LARP_VOICE_GRAB"; exit 0 ;;
  esac
fi
if [ -n "$LARP_USER_EDITOR" ]; then exec $LARP_USER_EDITOR "$@"; fi
exec "$(command -v nano || echo vi)" "$@"
`

let written: Promise<void> | null = null
export function writeVoiceEditor(): Promise<void> {
  written ??= writeFile(editorPath, EDITOR).then(() => chmod(editorPath, 0o755))
  return written
}

/** The session's environment for the editor above. */
export function voiceEnv(id: string, base: NodeJS.ProcessEnv): Record<string, string> {
  const own = base.LARP_USER_EDITOR ?? base.VISUAL ?? base.EDITOR ?? ''
  return { VISUAL: editorPath, EDITOR: editorPath, LARP_USER_EDITOR: own, LARP_VOICE_GRAB: join(STATE, `${id}.voice-grab`) }
}

export interface Term {
  write(d: string): void
  screen(): string[]
}

const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))

export class Dictation {
  private repeat: NodeJS.Timeout | null = null
  private cap: NodeJS.Timeout | null = null
  private seen = Date.now()
  private finishing: Promise<string | null> | null = null
  private done = false

  private id: string
  private term: Term
  /** Called when the app stopped saying `keep`: the words stay in Claude Code's prompt box. */
  private onLost: () => void

  constructor(id: string, term: Term, onLost: () => void) {
    this.id = id
    this.term = term
    this.onLost = onLost
  }

  get on(): boolean {
    return !!this.repeat
  }

  /** Holding Space or reading the words: Enter typed now would send them. */
  get busy(): boolean {
    return !!this.repeat || (!!this.finishing && !this.done)
  }

  /** Claude Code's prompt box is up and no dialog: anywhere else Space would answer something. */
  private atPrompt(): boolean {
    const lines = this.term.screen()
    return readVoice(lines).box && !readScreen(lines).prompt
  }

  /** Hold Space. Refused unless Claude Code is at its prompt; let go at once when a dialog comes up. */
  start(): void {
    if (this.repeat) return
    if (this.finishing) throw new Error('the last dictation is still being read')
    if (!this.atPrompt()) throw new Error('Claude Code is not at its prompt')
    this.seen = Date.now()
    this.term.write(' ')
    this.repeat = setInterval(() => {
      if (Date.now() - this.seen > KEEP_MS) {
        this.release()
        this.onLost()
      } else if (this.atPrompt()) this.term.write(' ')
      else this.release()
    }, REPEAT_MS)
    this.cap = setTimeout(() => this.release(), CAP_MS)
  }

  /** The app still has the button on. */
  keep(): void {
    this.seen = Date.now()
  }

  /** Let go of Space. */
  release(): void {
    if (this.repeat) clearInterval(this.repeat)
    if (this.cap) clearTimeout(this.cap)
    this.repeat = this.cap = null
  }

  /** Let go, wait for the words, take them out of Claude Code's prompt box. Null when they could not be read. A second call gets the same result: two grabs at once would remove each other's flag. */
  finish(): Promise<string | null> {
    this.finishing ??= this.settle().finally(() => (this.done = true))
    return this.finishing
  }

  private async settle(): Promise<string | null> {
    this.release()
    const end = Date.now() + SETTLE_MS
    let quiet = 0
    // "listening…" stays a moment after the last Space; then "Transcribing…"; then the words are in.
    while (Date.now() < end && quiet < 3) {
      await sleep(100)
      quiet = readVoice(this.term.screen()).state ? 0 : quiet + 1
    }
    return this.grab()
  }

  /** Claude Code's prompt, whole, and the box left empty. */
  private async grab(): Promise<string | null> {
    // Ctrl+G means something else in a dialog: then the words stay in Claude Code's prompt box.
    if (!this.atPrompt()) return null
    await writeVoiceEditor()
    const flag = join(STATE, `${this.id}.voice-grab`)
    const out = `${flag}.txt`
    await rm(out, { force: true })
    await writeFile(flag, '')
    this.term.write('\x07')
    const end = Date.now() + GRAB_MS
    while (Date.now() < end && !existsSync(out)) await sleep(30)
    await rm(flag, { force: true })
    // Claude Code clears the screen for the editor and draws it again after.
    for (let k = 0; k < 30 && !readVoice(this.term.screen()).box; k++) await sleep(50)
    if (!existsSync(out)) return null
    const text = await readFile(out, 'utf8')
    await rm(out, { force: true })
    return text.trim()
  }
}
