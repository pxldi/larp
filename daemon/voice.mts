// Dictation for the chat view through Claude Code's own voice mode. LARP's composer is not Claude Code's
// prompt, so the daemon plays the person holding Space in hold mode: Space repeats into the terminal while
// the mic button is on, Claude Code records and puts the words into its own prompt box, and once the
// button goes off the daemon takes them out of there (Ctrl+G, with an editor that hands the file to LARP).
// Tap mode would send the prompt by itself at three words, so it is hold mode with autoSubmit off.
// All of it only with Settings > Voice dictation on (config.json `voice`); off, sessions start as without it.
import { execFile } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { chmod, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STATE } from './state.mts'
import { modalUp, readScreen } from '../shared/screen.mts'
import { promptText, readVoice, voiceProblem } from '../shared/voice.mts'

/** Goes into a claude session's --settings. Dictation's language is the `language` setting's. */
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
const REDRAW_MS = 1500

export const editorPath = (state = STATE): string => join(state, 'voice-editor.sh')

/**
 * Claude Code opens $VISUAL/$EDITOR for Ctrl+G and so do the commands it runs (git commit). This one acts only
 * while LARP asks (the flag file exists) and only on Claude Code's own prompt file: it copies the prompt out
 * and puts the flag's content in its place. Anything else goes to the person's own editor, run the way git
 * runs $EDITOR (through the shell, so "code --wait" works).
 */
export const EDITOR = `#!/bin/sh
for f; do :; done
g=$LARP_VOICE_GRAB
if [ -n "$g" ] && [ -e "$g" ]; then
  case "$f" in
    */claude-prompt-*.md) cp "$f" "$g.txt" && cp "$g" "$f"; s=$?; rm -f "$g"; exit $s ;;
  esac
fi
if [ -n "$LARP_USER_EDITOR" ]; then eval "exec $LARP_USER_EDITOR \\"\\$@\\""; fi
exec "$(command -v nano || echo vi)" "$@"
`

const written = new Map<string, Promise<void>>()
export function writeVoiceEditor(state = STATE): Promise<void> {
  const file = editorPath(state)
  let w = written.get(file)
  if (!w) {
    w = writeFile(file, EDITOR)
      .then(() => chmod(file, 0o755))
      .catch((e: unknown) => {
        written.delete(file)
        throw e
      })
    written.set(file, w)
  }
  return w
}

/** The session's environment for the editor above. An empty VISUAL counts as unset, as in git. */
export function voiceEnv(id: string, base: NodeJS.ProcessEnv, state = STATE): Record<string, string> {
  const own = base.LARP_USER_EDITOR || base.VISUAL || base.EDITOR || ''
  const editor = editorPath(state)
  return { VISUAL: editor, EDITOR: editor, LARP_USER_EDITOR: own, LARP_VOICE_GRAB: join(state, `${id}.voice-grab`) }
}

// ---- Can this Claude Code dictate?

/** In Claude Code's executable when it has the voice mode LARP drives: the speech endpoint and hold mode's setting. */
export const VOICE_MARKERS = ['voice_stream', 'hold-to-talk']
/** Claude Code's own words when the login is not a claude.ai one. */
export const NO_LOGIN = 'Voice mode needs a Claude.ai account. Run /login to sign in.'

/** Whether a file holds every marker. Read in 1 MB pieces: Claude Code's executable is about 300 MB. */
export async function fileHas(file: string, words: string[]): Promise<boolean> {
  const need = words.map((w) => Buffer.from(w))
  const found = new Set<number>()
  const overlap = Math.max(...need.map((b) => b.length)) - 1
  let tail = Buffer.alloc(0)
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
    const buf = Buffer.concat([tail, chunk as Buffer])
    need.forEach((b, i) => {
      if (!found.has(i) && buf.includes(b)) found.add(i)
    })
    if (found.size === need.length) return true
    tail = buf.subarray(Math.max(0, buf.length - overlap))
  }
  return false
}

/** Its output; with `anyExit`, also when it exits non-zero (`claude auth status` exits 1 when signed out). */
async function isScript(file: string): Promise<boolean> {
  const h = await open(file, 'r')
  try {
    const b = Buffer.alloc(2)
    await h.read(b, 0, 2, 0)
    return b.toString() === '#!'
  } finally {
    await h.close()
  }
}

const run = (cmd: string, args: string[], env?: NodeJS.ProcessEnv, anyExit = false): Promise<string> =>
  new Promise((ok, fail) => execFile(cmd, args, { env, timeout: 10_000 }, (e, out) => (e && !(anyExit && out) ? fail(e) : ok(out))))

const probes = new Map<string, Promise<boolean | null>>()
/**
 * The markers in the executable, looked up once per file (path, size and time: an update gets a new look). Null
 * for a script (a wrapper around the real executable): it cannot tell, so it does not block.
 */
export async function cliHasVoice(claude: string): Promise<boolean | null> {
  const real = await realpath(claude)
  const st = await stat(real)
  const key = `${real}:${st.size}:${st.mtimeMs}`
  let p = probes.get(key)
  if (!p) {
    p = fileHas(real, VOICE_MARKERS).then(async (has) => has || ((await isScript(real)) ? null : false))
    probes.set(key, p)
  }
  return p
}

/**
 * Null when `claude auth status` says the login is a claude.ai one, else Claude Code's own message. Only
 * loggedIn and authMethod are read; the rest (email, organization) is not kept. Null too when the command
 * fails: then Claude Code says what is wrong itself, on the session's screen.
 */
export async function voiceLogin(claude: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  let j: { loggedIn?: unknown; authMethod?: unknown }
  try {
    j = JSON.parse(await run(claude, ['auth', 'status', '--json'], env, true)) as typeof j
  } catch {
    return null
  }
  return j.loggedIn === true && j.authMethod === 'claude.ai' ? null : NO_LOGIN
}

const logins = new Map<string, { at: number; p: Promise<string | null> }>()
/** Why sessions on this Claude Code and login cannot dictate, or null. The login is asked again after a minute. */
export async function voiceProbe(claude: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  let has: boolean | null
  try {
    has = await cliHasVoice(claude)
  } catch {
    return `Claude Code was not found at ${claude}.`
  }
  if (has === false) {
    const v = await run(claude, ['--version'], env).then((o) => o.trim().split(/\s+/)[0], () => '')
    return `Claude Code ${v ? `${v} ` : ''}has no voice mode. Update Claude Code to dictate.`
  }
  const key = `${claude}\n${env.CLAUDE_CONFIG_DIR ?? ''}`
  const was = logins.get(key)
  if (was && Date.now() - was.at < 60_000) return was.p
  const p = voiceLogin(claude, env)
  logins.set(key, { at: Date.now(), p })
  return p
}

// ---- Holding Space

export interface Term {
  write(d: string): void
  screen(): string[]
  /** The screen without dim text: an empty prompt shows a dim suggestion ("Try …"), typed text is not dim. */
  typed(): string[]
}

const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))

export class Dictation {
  private repeat: NodeJS.Timeout | null = null
  private cap: NodeJS.Timeout | null = null
  private redraw: NodeJS.Timeout | null = null
  private seen = Date.now()
  private starting = false
  private finishing: Promise<string | null> | null = null
  private done = false
  /** What was in Claude Code's prompt before: taken out for the dictation and put back after it. */
  private before = ''
  /** That text, when it could not be put back (a dialog came up): the app puts it into its composer instead. */
  draft: string | null = null
  /** A message about the microphone already on screen at the start (it stays until Claude Code draws that row again). */
  private stale: string | null = null

  private id: string
  private term: Term
  private state: string
  /** Called when the app stopped saying `keep`: the words stay in Claude Code's prompt box. */
  private onLost: () => void

  constructor(id: string, term: Term, onLost: () => void, state = STATE) {
    this.id = id
    this.term = term
    this.onLost = onLost
    this.state = state
  }

  get on(): boolean {
    return !!this.repeat
  }

  /** Holding Space or reading the words: Enter typed now would send them. */
  get busy(): boolean {
    return this.starting || !!this.repeat || (!!this.finishing && !this.done)
  }

  /** Claude Code's prompt box is up and no dialog: anywhere else Space would answer something. */
  private atPrompt(): boolean {
    const lines = this.term.screen()
    return readVoice(lines).box && !modalUp(readScreen(lines))
  }

  /**
   * Hold Space. Refused unless Claude Code is at its prompt; let go at once when a dialog comes up or Claude
   * Code says it cannot record. Text typed into Claude Code's prompt (in the terminal view) is taken out
   * first, so the box holds only the dictated words, and goes back in once they are read.
   */
  async start(): Promise<void> {
    if (this.repeat || this.starting) return
    if (this.finishing) throw new Error('the last dictation is still being read')
    if (!this.atPrompt()) throw new Error('Claude Code is not at its prompt')
    this.starting = true
    try {
      if (promptText(this.term.typed())) {
        const had = await this.swap('')
        if (had === null) throw new Error("could not take the text out of Claude Code's prompt")
        this.before = had
      }
      this.stale = voiceProblem(this.term.screen())
      this.seen = Date.now()
      this.term.write(' ')
      this.repeat = setInterval(() => this.tick(), REPEAT_MS)
      this.cap = setTimeout(() => this.release(), CAP_MS)
    } finally {
      this.starting = false
    }
  }

  private tick(): void {
    if (Date.now() - this.seen > KEEP_MS) {
      this.release()
      this.onLost()
      return
    }
    // Claude Code cannot record (no microphone, paused): further Spaces would go in as typed spaces.
    const lines = this.term.screen()
    const problem = voiceProblem(lines)
    if (problem && problem !== this.stale && !readVoice(lines).state) {
      this.release()
      // ALSA's lines stay in the terminal view over the prompt box until Claude Code draws it again (Ctrl+L),
      // after its own message ("Voice input is failing repeatedly …", about a second later).
      this.redraw = setTimeout(() => {
        this.redraw = null
        try {
          if (!this.repeat && this.atPrompt()) this.term.write('\x0c')
        } catch {
          // The session ended in the meantime.
        }
      }, REDRAW_MS)
    } else if (this.atPrompt()) this.term.write(' ')
    else this.release()
  }

  /** The app still has the button on. */
  keep(): void {
    this.seen = Date.now()
  }

  /** The session ended: nothing more goes into its terminal. */
  dispose(): void {
    this.release()
    if (this.redraw) clearTimeout(this.redraw)
    this.redraw = null
  }

  /** Let go of Space. */
  release(): void {
    if (this.repeat) clearInterval(this.repeat)
    if (this.cap) clearTimeout(this.cap)
    this.repeat = this.cap = null
  }

  /**
   * Let go, wait for the words, take them out of Claude Code's prompt box and put back what was there before.
   * Null when they could not be read. A second call gets the same result: two grabs at once would remove each
   * other's flag.
   */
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
    // Nothing to read and nothing to put back: no Ctrl+G, so the screen does not flicker.
    if (!this.before && !promptText(this.term.typed())) return ''
    const text = await this.swap(this.before)
    if (text === null && this.before.trim()) this.draft = this.before.trim()
    return text === null ? null : text.trim()
  }

  /** Claude Code's prompt, whole, with `next` in its place. Null when it could not be read. */
  private async swap(next: string): Promise<string | null> {
    // Ctrl+G means something else in a dialog: then the words stay in Claude Code's prompt box.
    if (!this.atPrompt()) return null
    await writeVoiceEditor(this.state)
    const flag = join(this.state, `${this.id}.voice-grab`)
    const out = `${flag}.txt`
    await rm(out, { force: true })
    await writeFile(flag, next)
    this.term.write('\x07')
    const end = Date.now() + GRAB_MS
    while (Date.now() < end && !existsSync(out)) await sleep(30)
    await rm(flag, { force: true })
    // Claude Code clears the screen for the editor and draws it again after.
    for (let k = 0; k < 30 && !readVoice(this.term.screen()).box; k++) await sleep(50)
    if (!existsSync(out)) return null
    const text = await readFile(out, 'utf8')
    await rm(out, { force: true })
    return text
  }
}
