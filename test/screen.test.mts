// The screen reader against screens recorded from a real Claude Code (scripts/capture.mts).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { keysFor, readScreen } from '../shared/screen.mts'

const fx = (name: string): string[] =>
  JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8')) as string[]
const labels = (name: string) => readScreen(fx(name)).prompt?.choices.map((c) => c.label)

test('bash permission: numbered choices, command in the body', () => {
  const p = readScreen(fx('bash-permission')).prompt!
  assert.equal(p.title, 'Bash command')
  assert.equal(p.question, 'Do you want to proceed?')
  assert.ok(p.body.some((l) => l.includes('date > now.txt')))
  assert.deepEqual(p.choices.map((c) => c.n), ['1', '2', '3', '4'])
  assert.equal(p.choices[3].label, 'No')
  assert.equal(p.cursor, 0)
  assert.deepEqual(keysFor(p, p.choices[3]), ['4'])
})

test('write permission: wrapped choice keeps its tail as description', () => {
  const p = readScreen(fx('write-permission')).prompt!
  assert.equal(p.title, 'Create file')
  assert.equal(p.question, 'Do you want to create hello.txt?')
  assert.equal(p.choices.length, 3)
  assert.equal(p.choices[1].desc, '(shift+tab)')
})

test('question: descriptions and "type something else"', () => {
  const p = readScreen(fx('question')).prompt!
  assert.equal(p.question, 'Which color do you prefer?')
  assert.equal(p.title, 'Ask · Color')
  assert.deepEqual(p.body, [])
  assert.deepEqual(p.choices.map((c) => c.label), ['Red', 'Green', 'Blue', 'Type something else'])
  assert.equal(p.choices[0].desc, 'Choose red.')
  assert.ok(p.choices[3].other)
  assert.equal(p.multi, false)
  assert.deepEqual(keysFor(p, p.choices[3], 'purple'), ['\x1b[B', '\x1b[B', '\x1b[B', 'purple', '\r'])
})

test('multi-select: checkboxes, digits toggle, submit by arrows', () => {
  const p = readScreen(fx('question-multi')).prompt!
  assert.equal(p.multi, true)
  assert.deepEqual(p.choices.map((c) => c.label), ['Apple', 'Banana', 'Cherry', 'Date', 'Type something else', 'Submit'])
  assert.deepEqual(p.choices.slice(0, 4).map((c) => c.checked), [false, false, false, false])
  const t = readScreen(fx('multi-toggled')).prompt!
  assert.deepEqual(t.choices.map((c) => c.checked).slice(0, 4), [false, true, false, false])
  const submit = t.choices.find((c) => c.submit)!
  assert.deepEqual(keysFor(t, t.choices[2]), ['3'])
  assert.deepEqual(keysFor(t, submit), ['\x1b[B', '\x1b[B', '\x1b[B', '\x1b[B', '\x1b[B', '\r'])
  const s = readScreen(fx('multi-submit')).prompt!
  assert.equal(s.cursor, 5)
  assert.ok(s.choices[5].submit)
})

test('plan approval: the plan is the body', () => {
  const p = readScreen(fx('plan')).prompt!
  assert.equal(p.question, 'Would you like to proceed?')
  assert.ok(p.body.some((l) => l.includes('Plan: Add "Hello" to README.md')))
  assert.equal(p.choices[0].label, 'Yes, and use auto mode')
  assert.equal(p.choices.length, 3)
})

test('folder trust: no numbers, cursor on "No"', () => {
  const p = readScreen(fx('trust')).prompt!
  assert.deepEqual(p.choices.map((c) => c.label), ['No, exit', 'Yes, I trust this folder'])
  assert.equal(p.title, 'Accessing workspace:')
  assert.deepEqual(keysFor(p, p.choices[1]), ['\x1b[B', '\r'])
})

test('typed free text and cursor on the last choice', () => {
  const o = readScreen(fx('other-cursor')).prompt!
  assert.equal(o.cursor, 3)
  assert.equal(labels('other-typed')?.[3], 'purple')
})

test('working and idle screens have no prompt', () => {
  const w = readScreen(fx('spinner'))
  assert.equal(w.prompt, null)
  assert.match(w.working ?? '', /^Channeling…/)
  assert.equal(w.mode, 'manual')
  assert.equal(w.effort, 'medium')
  const i = readScreen(fx('idle'))
  assert.equal(i.prompt, null)
  assert.equal(i.working, null)
})

test('a question that wraps onto two lines stays one question', () => {
  const p = readScreen(fx('ask-wrapped')).prompt
  assert.equal(p?.question, 'The upload test failed in 3 of the last 10 CI runs. How should we handle it?')
  assert.equal(p?.title, 'Ask · Upload test')
  assert.deepEqual(p?.body, [])
})
