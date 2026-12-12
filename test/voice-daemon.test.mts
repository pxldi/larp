// Dictation in the daemon: the switch in Settings (off, sessions start as without it), the editor that hands
// Claude Code's prompt to LARP and passes everything else to the person's own editor, and the Space holding
// against a fake terminal that draws hold mode's screens and runs the editor for Ctrl+G.
import { tmp } from './isolate.mts'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Session } from '../shared/protocol.ts'
import { claudeCli } from '../daemon/claude-cli.mts'
import { STATE } from '../daemon/state.mts'
import { cliHasVoice, Dictation, editorPath, fileHas, NO_LOGIN, voiceEnv, voiceLogin, writeVoiceEditor, type Term } from '../daemon/voice.mts'

// Dictation is off on Windows: its editor is a sh script and its keys go through ConPTY, both unported.
const LINUX_ONLY = { skip: process.platform === 'win32' && 'voice dictation is Linux-only for now' }

const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))

const session = (id: string): Session =>
  ({
    id,
    key: null,
    name: id,
    dir: tmp,
    prompt: null,
    createdAt: '2026-01-01T10:00:00Z',
    status: 'new',
    statusAt: null,
    running: false,
    remote: null,
    agent: 'claude',
    // An empty config dir: the settings file must not chain the real status line.
    configDir: join(tmp, 'cfg')
  }) as Session

const cli = (voice: boolean) =>
  claudeCli({ claude: '/bin/true', remoteControl: false, args: [], env: { X: '1' }, autoCompactWindow: null, voice: async () => voice })

mkdirSync(STATE, { recursive: true })
mkdirSync(join(tmp, 'cfg'), { recursive: true })

// The editor folder is set up before the first test: on Windows the first tests are skipped and end at once, and
// --test-force-exit would end the file while a later top-level await still runs, so its tests would never register.
const ed = join(tmp, 'editor')
mkdirSync(ed, { recursive: true })
await writeVoiceEditor(ed)
/** The person's own editor: notes its arguments, exits 3. */
const mine = join(ed, 'my editor.sh')
writeFileSync(mine, `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(ed, 'mine.args')}'\nexit 3\n`)
chmodSync(mine, 0o755)

test('switch off: no voice settings, no editor, no LARP_ variables', LINUX_ONLY, async () => {
  const s = session('v-off')
  const l = await cli(false).start(s, { model: null, effort: null, role: null })
  const settings = JSON.parse(readFileSync(join(STATE, 'v-off.settings.json'), 'utf8')) as Record<string, unknown>
  assert.equal('voice' in settings, false)
  assert.deepEqual(l.env, { X: '1' })
  assert.equal(s.voice, false)
  const r = await cli(false).resume(s, null)
  assert.deepEqual(r.env, { X: '1' })
})

test('switch on: hold mode without auto-send, the editor in VISUAL and EDITOR, on start and on resume', LINUX_ONLY, async () => {
  const s = session('v-on')
  const l = await cli(true).start(s, { model: null, effort: null, role: null })
  const settings = JSON.parse(readFileSync(join(STATE, 'v-on.settings.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual(settings.voice, { enabled: true, mode: 'hold', autoSubmit: false })
  assert.equal(l.env.X, '1')
  assert.equal(l.env.VISUAL, editorPath())
  assert.equal(l.env.EDITOR, editorPath())
  assert.equal(l.env.LARP_VOICE_GRAB, join(STATE, 'v-on.voice-grab'))
  assert.equal(s.voice, true)
  assert.ok(existsSync(editorPath()))
  const r = await cli(true).resume(s, null)
  assert.equal(r.env.VISUAL, editorPath())
})

test('voiceEnv: the person editor is VISUAL, else EDITOR; an empty VISUAL counts as unset', LINUX_ONLY, () => {
  assert.equal(voiceEnv('a', { VISUAL: 'code --wait', EDITOR: 'vim' }).LARP_USER_EDITOR, 'code --wait')
  assert.equal(voiceEnv('a', { VISUAL: '', EDITOR: 'vim' }).LARP_USER_EDITOR, 'vim')
  assert.equal(voiceEnv('a', {}).LARP_USER_EDITOR, '')
  // A session started from inside another one keeps the first editor.
  assert.equal(voiceEnv('a', { VISUAL: editorPath(), LARP_USER_EDITOR: 'helix' }).LARP_USER_EDITOR, 'helix')
})

// ---- The editor

const runEditor = (args: string[], env: Record<string, string>) => {
  const r = spawnSync(editorPath(ed), args, { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })
  const got = existsSync(join(ed, 'mine.args')) ? readFileSync(join(ed, 'mine.args'), 'utf8') : null
  execFileSync('rm', ['-f', join(ed, 'mine.args')])
  return { code: r.status, args: got }
}
const prompt = join(ed, 'claude-prompt-1234.md')
const grab = join(ed, 's.voice-grab')
const env = (user: string): Record<string, string> => ({ LARP_USER_EDITOR: user, LARP_VOICE_GRAB: grab })

test('editor: Claude Code prompt file with LARP asking: copied out, the flag content put in, the person editor not run', LINUX_ONLY, () => {
  writeFileSync(prompt, 'Hallo Welt\n')
  writeFileSync(grab, 'mein Entwurf')
  const r = runEditor([prompt], env(`'${mine}'`))
  assert.equal(r.code, 0)
  assert.equal(r.args, null)
  assert.equal(readFileSync(`${grab}.txt`, 'utf8'), 'Hallo Welt\n')
  assert.equal(readFileSync(prompt, 'utf8'), 'mein Entwurf')
  assert.equal(existsSync(grab), false)
})

test('editor: the prompt file without LARP asking goes to the person editor', LINUX_ONLY, () => {
  const r = runEditor([prompt], env(`'${mine}'`))
  assert.equal(r.code, 3)
  assert.equal(r.args, `${prompt}\n`)
})

test('editor: another file while LARP asks (git commit) goes to the person editor, and the flag stays', LINUX_ONLY, () => {
  writeFileSync(grab, '')
  const msg = join(ed, 'COMMIT_EDITMSG')
  const r = runEditor([msg], env(`'${mine}'`))
  assert.equal(r.code, 3)
  assert.equal(r.args, `${msg}\n`)
  assert.equal(existsSync(grab), true)
  execFileSync('rm', ['-f', grab])
})

test('editor: the person editor with arguments of its own, quoted ones too, and all of the caller arguments', LINUX_ONLY, () => {
  const r = runEditor(['+12', join(ed, 'a file.txt')], env(`'${mine}' --wait "two words"`))
  assert.equal(r.code, 3)
  assert.equal(r.args, `--wait\ntwo words\n+12\n${join(ed, 'a file.txt')}\n`)
})

test('editor: no editor of the person: nano, else vi, with the arguments', LINUX_ONLY, () => {
  const bin = join(ed, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'nano'), `#!/bin/sh\nprintf 'nano %s\\n' "$@" > '${join(ed, 'mine.args')}'\n`)
  chmodSync(join(bin, 'nano'), 0o755)
  const r = spawnSync(editorPath(ed), ['x.txt'], { env: { PATH: `${bin}:/usr/bin:/bin`, LARP_USER_EDITOR: '' }, encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(readFileSync(join(ed, 'mine.args'), 'utf8'), 'nano x.txt\n')
  execFileSync('rm', ['-f', join(ed, 'mine.args')])
})

// ---- Can it dictate

test('fileHas: markers across a 1 MB piece boundary', LINUX_ONLY, async () => {
  const f = join(tmp, 'blob')
  const buf = Buffer.alloc((1 << 20) + 100, 0x61)
  buf.write('voice_stream', (1 << 20) - 5)
  buf.write('hold-to-talk', 10)
  writeFileSync(f, buf)
  assert.equal(await fileHas(f, ['voice_stream', 'hold-to-talk']), true)
  assert.equal(await fileHas(f, ['voice_stream', 'missing']), false)
})

test('cliHasVoice: a binary without the markers cannot dictate; a wrapper script cannot tell, so it does not block', LINUX_ONLY, async () => {
  const bin = join(tmp, 'old-claude')
  writeFileSync(bin, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2, 3]))
  assert.equal(await cliHasVoice(bin), false)
  const shim = join(tmp, 'claude-shim')
  writeFileSync(shim, '#!/bin/sh\nexec /opt/claude "$@"\n')
  assert.equal(await cliHasVoice(shim), null)
})

test('voiceLogin: only a claude.ai login can dictate; the rest of the status is not looked at', LINUX_ONLY, async () => {
  const fake = join(tmp, 'fake-claude')
  // Signed out, 2.1.341 prints the status and exits 1.
  writeFileSync(fake, `#!/bin/sh\ncat "$FAKE_STATUS"\ngrep -q '"loggedIn":false' "$FAKE_STATUS" && exit 1\nexit 0\n`)
  chmodSync(fake, 0o755)
  const status = join(tmp, 'status.json')
  const env = { PATH: process.env.PATH, FAKE_STATUS: status }
  writeFileSync(status, JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'demo@example.com' }))
  assert.equal(await voiceLogin(fake, env), null)
  writeFileSync(status, JSON.stringify({ loggedIn: true, authMethod: 'api_key' }))
  assert.equal(await voiceLogin(fake, env), NO_LOGIN)
  writeFileSync(status, JSON.stringify({ loggedIn: false, authMethod: 'none' }))
  assert.equal(await voiceLogin(fake, env), NO_LOGIN)
  // Not JSON (an old Claude Code): no verdict, Claude Code says it on screen.
  writeFileSync(status, 'unknown command')
  assert.equal(await voiceLogin(fake, env), null)
})

// ---- Holding Space

const RULE = '─'.repeat(60)

/**
 * Claude Code in hold mode, as far as the daemon sees it: Space repeated makes it listen, 200 ms without one ends
 * the recording and the words go into the prompt (after anything already there); Ctrl+G runs $VISUAL on the
 * prompt file. An empty prompt shows a dim suggestion.
 */
class FakeClaude implements Term {
  prompt = ''
  listening = false
  last = 0
  ctrlG = 0
  spaces = 0
  redraws = 0
  extra: string[] = []
  private words: string
  private timer: NodeJS.Timeout

  constructor(words: string) {
    this.words = words
    this.timer = setInterval(() => {
      // Claude Code ends at 200 ms; 400 here, so a busy test machine that skips a 50 ms Space does not end it early.
      if (this.listening && Date.now() - this.last > 400) {
        this.listening = false
        if (this.words) this.prompt = this.prompt ? `${this.prompt} ${this.words}` : this.words
      }
    }, 20)
  }

  stop(): void {
    clearInterval(this.timer)
  }

  write(d: string): void {
    if (d === ' ') {
      this.spaces++
      this.last = Date.now()
      this.listening = true
    } else if (d === '\x07') {
      this.ctrlG++
      const file = join(ed, `claude-prompt-${this.ctrlG}.md`)
      writeFileSync(file, this.prompt)
      execFileSync(editorPath(ed), [file], { env: { ...process.env, ...voiceEnv('d', {}, ed) } })
      this.prompt = readFileSync(file, 'utf8')
    } else if (d === '\x0c') {
      this.redraws++
      this.extra = []
    } else throw new Error(`unexpected ${JSON.stringify(d)}`)
  }

  private draw(dim: boolean): string[] {
    const box = this.prompt ? this.prompt.split('\n').map((l, i) => (i ? `  ${l}` : `❯ ${l}`)) : [dim ? '❯ Try "fix lint errors"' : '❯ ']
    return ['', ...this.extra, `${' '.repeat(40)}${this.listening ? 'listening…' : '◐ medium · /effort'}`, RULE, ...box, RULE, '  demo']
  }

  screen(): string[] {
    return this.draw(true)
  }

  typed(): string[] {
    return this.draw(false)
  }
}

test('dictation into an empty prompt: the words come out, the prompt stays empty', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo Welt')
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  await sleep(300)
  assert.equal(d.on, true)
  assert.ok(t.spaces >= 4)
  assert.equal(await d.finish(), 'Hallo Welt')
  assert.equal(t.prompt, '')
  assert.equal(t.ctrlG, 1)
  t.stop()
})

test('text typed into Claude Code prompt before: taken out for the dictation and put back after it', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo Welt')
  t.prompt = 'mein Entwurf'
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  assert.equal(t.prompt, '')
  await sleep(300)
  // The route returns these words for stop and drops them for cancel; either way the draft is back.
  assert.equal(await d.finish(), 'Hallo Welt')
  assert.equal(t.prompt, 'mein Entwurf')
  assert.equal(t.ctrlG, 2)
  t.stop()
})

test('no words: nothing to take out, no Ctrl+G', LINUX_ONLY, async () => {
  const t = new FakeClaude('')
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  await sleep(200)
  assert.equal(await d.finish(), '')
  assert.equal(t.ctrlG, 0)
  t.stop()
})

test('no microphone: Space stops as soon as ALSA says so', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo')
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  // The fake keeps "listening…" up while Space comes; the real one never gets there without a device.
  t.listening = false
  t.last = 0
  t.extra = ['ALSA lib pcm.c:2722:(snd_pcm_open_noupdate) [error.pcm] Unknown PCM default']
  const was = t.spaces
  await sleep(150)
  assert.equal(d.on, false)
  assert.ok(t.spaces <= was + 1)
  // Then Claude Code draws the box again over ALSA's lines.
  await sleep(1600)
  assert.equal(t.redraws, 1)
  t.stop()
})

test('an old microphone message on screen at the start does not stop the new dictation', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo')
  t.extra = ['  No audio detected from microphone. Check that the correct input device is selected']
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  await sleep(200)
  assert.equal(d.on, true)
  assert.equal(await d.finish(), 'Hallo')
  t.stop()
})

test('the app stops saying keep: Space is let go and the words stay in Claude Code', LINUX_ONLY, async () => {
  // KEEP_MS is 6 s; the test only checks that keep() holds it and release() lets go.
  const t = new FakeClaude('Hallo')
  let lost = false
  const d = new Dictation('d', t, () => (lost = true), ed)
  await d.start()
  d.keep()
  await sleep(100)
  assert.equal(d.on, true)
  d.release()
  assert.equal(d.on, false)
  assert.equal(lost, false)
  t.stop()
})

test('a dialog comes up while dictating: the draft taken out cannot go back, so it goes to the app', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo')
  t.prompt = 'mein Entwurf'
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  await sleep(150)
  const draw = t.screen.bind(t)
  t.screen = () => ['Do you want to proceed?', '❯ 1. Yes', '  2. No']
  await sleep(150)
  assert.equal(d.on, false)
  assert.equal(await d.finish(), null)
  assert.equal(d.draft, 'mein Entwurf')
  t.screen = draw
  t.stop()
})

test('the session ends before the redraw after a microphone problem: nothing is written', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo')
  const d = new Dictation('d', t, () => {}, ed)
  await d.start()
  t.listening = false
  t.last = 0
  t.extra = ['ALSA lib pcm.c:2722:(snd_pcm_open_noupdate) [error.pcm] Unknown PCM default']
  await sleep(150)
  d.dispose()
  await sleep(1600)
  assert.equal(t.redraws, 0)
  t.stop()
})

test('a dialog in place of the prompt: refused', LINUX_ONLY, async () => {
  const t = new FakeClaude('Hallo')
  t.screen = () => ['Do you want to proceed?', '❯ 1. Yes', '  2. No']
  const d = new Dictation('d', t, () => {}, ed)
  await assert.rejects(d.start(), /not at its prompt/)
  t.stop()
})
