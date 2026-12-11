// The chat's cards for Claude Code's own dialogs: what a select offers and which way it steps.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readScreen } from '../shared/screen.mts'
import { actionRows, dialogParagraphs, formText, selectOptions, settingRows, stepToward } from '../src/renderer/src/lib/dialogcard.mts'

const fx = (name: string): string[] => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8')) as string[]

test('form card: settings rows, its buttons, the paragraph in one piece', () => {
  const f = readScreen(fx('cc345-automode-setup-70')).form!
  assert.deepEqual(settingRows(f).map((r) => r.label), ['How you use Claude here', 'Also scan shell history', 'Also scan your other repos'])
  assert.deepEqual(actionRows(f).map((r) => r.label), ['Continue'])
  assert.equal(
    formText(f),
    'Claude Code reads this project, your recent Claude sessions, and optionally your shell history and other repositories. Claude analyzes this data and customizes auto mode to make better decisions.'
  )
})

test('select: the recorded values, and the shorter way round to one', () => {
  const r = { i: 0, label: 'How you use Claude here', value: 'Mixed', control: 'select' as const }
  const o = selectOptions(r)
  assert.deepEqual(o, ['Mixed', 'Work', 'Open source', 'Hobby'])
  assert.equal(stepToward(o, 'Mixed', 'Work'), 1)
  assert.equal(stepToward(o, 'Mixed', 'Hobby'), -1, 'the list wraps: one step left')
  assert.equal(stepToward(o, 'Work', 'Work'), 0)
  assert.deepEqual(selectOptions({ ...r, label: 'Something new', value: 'A' }), ['A'], 'unknown: only its value, the card steps')
  assert.deepEqual(selectOptions({ ...r, value: 'Research' }), ['Mixed', 'Work', 'Open source', 'Hobby', 'Research'])
})

test('dialog card: paragraphs with the wrapped rows joined, a link on its own row', () => {
  const d = readScreen(fx('cc345-automode-unchecked')).dialog!
  const p = dialogParagraphs(d)
  assert.deepEqual(p[0], ["Auto mode's safety check runs on the server. Your requests go through 127.0.0.1:18911, and the check isn't getting through."])
  assert.equal(p.length, 4)
  assert.deepEqual(p[3], ['To fix this, use a Claude model and have the gateway allow the check:', 'https://code.claude.com/docs/en/llm-gateway-protocol#feature-pass-through'])
  assert.deepEqual(dialogParagraphs({ body: ['· one', '· two', 'wrapped', '', 'next'] }), [['· one', '· two wrapped'], ['next']])
})
