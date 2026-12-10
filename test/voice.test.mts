// Dictation read off Claude Code's screen (shapes as 2.1.341 draws them in hold mode), and the words put into
// the composer at its cursor. The made-up screens below test the reader's rules; the recorded ones at the end
// (test/fixtures/voice/<version>) are what Claude Code drew, so a version that draws them otherwise fails there.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { insertAt, NO_MIC, promptText, readVoice, voiceProblem } from '../shared/voice.mts'

const RULE = '─'.repeat(60)
const screen = (above: string, box: string[], top = RULE): string[] => [
  '',
  'Earlier output',
  '',
  `${' '.repeat(40)}${above}`,
  top,
  ...box,
  RULE,
  '  Sonnet (medium) │ demo',
  '  ⏵⏵ auto mode on (shift+tab to cycle)'
]

test('idle: the box is there, the row above is the effort hint', () => {
  // Claude Code puts a no-break space after the ❯.
  const v = readVoice(screen('◐ medium · /effort', ['❯ Try "fix lint errors"']))
  assert.deepEqual(v, { box: true, state: null, note: '◐ medium · /effort', words: null })
})

test('listening: words so far, wrapped lines joined, the level meter dropped', () => {
  const v = readVoice(screen('listening…', ['❯ Bitte prüfe die Datei über den Größenfehler und', '  schreib einen kurzen Test▆']))
  assert.equal(v.state, 'listening')
  assert.equal(v.words, 'Bitte prüfe die Datei über den Größenfehler und schreib einen kurzen Test')
})

test('listening before any word: only the meter', () => {
  assert.equal(readVoice(screen('listening…', ['❯ ▁'])).words, '')
})

test('transcribing', () => {
  assert.equal(readVoice(screen('Transcribing…', ['❯ Grüße.'])).state, 'transcribing')
})

test('a long prompt shows only its end: still the box', () => {
  const v = readVoice(screen('listening…', ['  Ende des Satzes█'], `─── ↑ 26 more ${'─'.repeat(40)}`))
  assert.equal(v.box, true)
  assert.equal(v.state, 'listening')
  assert.equal(v.words, 'Ende des Satzes')
})

test('an error on the row above is the note', () => {
  const v = readVoice(screen('No audio detected from microphone.', ['❯ Try "fix lint errors"']))
  assert.equal(v.state, null)
  assert.equal(v.note, 'No audio detected from microphone.')
})

test('no box on screen', () => {
  assert.equal(readVoice(['Some output', '', 'more']).box, false)
})

test('insertAt: at the cursor, spaces where words would touch', () => {
  assert.deepEqual(insertAt('', 0, 0, 'Hallo Welt'), { value: 'Hallo Welt', caret: 10 })
  assert.deepEqual(insertAt('Bitte', 5, 5, 'prüfe das'), { value: 'Bitte prüfe das', caret: 15 })
  assert.deepEqual(insertAt('Bitte  danach', 6, 6, 'prüfe'), { value: 'Bitte prüfe danach', caret: 11 })
  assert.deepEqual(insertAt('ab', 1, 1, 'X'), { value: 'a X b', caret: 3 })
  // Over a selection.
  assert.deepEqual(insertAt('alt neu', 0, 3, 'jung'), { value: 'jung neu', caret: 4 })
})

test('voiceProblem: found also where audio errors broke the box', () => {
  const lines = [
    '                 Voice input is failing repeatedly and has been paused. Check your microphone and try again in a moment.',
    'ALSA lib pcm.c:2722:(snd_pcm_open_noupdate) [error.pcm] Unknown PCM default─────────────',
    '❯\u00a0Try "fix lint errors"'
  ]
  assert.equal(voiceProblem(lines), 'Voice input is failing repeatedly and has been paused. Check your microphone and try again in a moment.')
  assert.equal(voiceProblem(screen('◐ medium · /effort', ['❯\u00a0Hallo'])), null)
})

test('voiceProblem: ALSA lines alone say there is no microphone', () => {
  const lines = screen('◐ medium · /effort', ['❯ Try "fix lint errors"'])
  lines.splice(6, 0, 'ALSA lib pcm.c:2722:(snd_pcm_open_noupdate) [error.pcm] Unknown PCM default')
  assert.equal(voiceProblem(lines), NO_MIC)
})

test('readVoice: a bottom rule covered by an ALSA line still closes the box', () => {
  const lines = screen('◐ medium · /effort', ['❯ Try "fix lint errors"'])
  lines[6] = `ALSA lib pcm.c:2722:(snd_pcm_open_noupdate) [error.pcm] Unknown PCM default${'─'.repeat(20)}`
  assert.equal(readVoice(lines).box, true)
})

test('promptText: typed text, several lines, a scrolled prompt, an empty box', () => {
  assert.equal(promptText(screen('', ['❯ mein Entwurf'])), 'mein Entwurf')
  assert.equal(promptText(screen('', ['❯ Zeile eins', '  Zeile zwei'])), 'Zeile eins\nZeile zwei')
  assert.equal(promptText(screen('', ['  das Ende'], `─── ↑ 3 more ${'─'.repeat(40)}`)), '…')
  // The dim suggestion is gone from the screen the daemon reads for this.
  assert.equal(promptText(screen('', ['❯ '])), '')
  assert.equal(promptText(['no box']), '')
})

// ---- Recorded screens: Claude Code's own output, captured in hold mode (see the folder's expect.json). A new
// Claude Code version: record the same screens into a folder of their own and point LARP_VOICE_CAPTURES at it.

const CAPTURES = process.env.LARP_VOICE_CAPTURES
  ? [process.env.LARP_VOICE_CAPTURES]
  : readdirSync(join(import.meta.dirname, 'fixtures/voice')).map((v) => join(import.meta.dirname, 'fixtures/voice', v))

type Want = Partial<Record<'box' | 'state' | 'note' | 'words' | 'problem' | 'prompt', boolean | string | null>>

for (const dir of CAPTURES) {
  const expect = JSON.parse(readFileSync(join(dir, 'expect.json'), 'utf8')) as Record<string, Want>
  for (const [name, want] of Object.entries(expect))
    test(`recorded ${basename(dir)}/${name}`, () => {
      const lines = readFileSync(join(dir, `${name}.txt`), 'utf8').replace(/\n$/, '').split('\n')
      const v = readVoice(lines)
      const got: Record<string, boolean | string | null> = { ...v, problem: voiceProblem(lines), prompt: promptText(lines) }
      for (const [k, w] of Object.entries(want)) {
        if (typeof w === 'string') assert.match(String(got[k]), new RegExp(w, 'u'), `${name}: ${k} = ${JSON.stringify(got[k])}`)
        else assert.equal(got[k], w, `${name}: ${k}`)
      }
    })
}
