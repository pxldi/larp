// The prompt card's presentation (lib/promptcard.mts): the kind of every prompt in fixtures/prompts.json, "(Recommended)" as a badge,
// what each choice says, the hint row, and the keys.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Prompt } from '../shared/screen.mts'
import { agyPermission } from '../daemon/agy-acp.mts'
import { buildPermissionPrompt, buildQuestionPrompt, claudePromptToScreen } from '../shared/claude-sdk.mts'

const { bodyLines, cardKey, composerKey, digitsType, headOf, hintOf, lookOf, moveHi, promptKey, promptKind, rowsOf, splitRecommended } = await import(
  '../src/renderer/src/lib/promptcard.mts'
)

const PROMPTS = JSON.parse(readFileSync(new URL('./fixtures/prompts.json', import.meta.url), 'utf8')) as Record<string, Prompt>
const cc = (name: string): Prompt => {
  assert.ok(PROMPTS[name], name)
  return PROMPTS[name]
}

test('"(Recommended)" becomes a badge and leaves the title', () => {
  assert.deepEqual(splitRecommended('Blue (Recommended)'), { text: 'Blue', recommended: true })
  assert.deepEqual(splitRecommended('Quarantine it (recommended) for now'), { text: 'Quarantine it for now', recommended: true })
  assert.deepEqual(splitRecommended('Blue'), { text: 'Blue', recommended: false })
  assert.deepEqual(splitRecommended('Recommended settings'), { text: 'Recommended settings', recommended: false })
  // A label that is nothing but the mark keeps it.
  assert.deepEqual(splitRecommended('(Recommended)'), { text: '(Recommended)', recommended: false })
})

test('a recommended option shows as such', () => {
  const p = cc('ask-recommended')
  const blue = p.choices[0]
  assert.equal(blue.label, 'Blue (Recommended)')
  assert.deepEqual(lookOf('question', blue), { title: 'Blue', note: 'Matches the header', tone: 'plain', recommended: true })
  assert.deepEqual(lookOf('question', p.choices[1]), { title: 'Green', note: 'Stands out more', tone: 'plain', recommended: false })
})

test('every prompt gets a kind, and the card lists each choice once', () => {
  const kinds: Record<string, string> = {}
  for (const [name, p] of Object.entries(PROMPTS)) {
    kinds[name] = promptKind(p)
    const shown = [...rowsOf(p), ...p.choices.filter((c) => c.submit)].map((c) => c.i).sort((a, b) => a - b)
    assert.deepEqual(shown, p.choices.map((c) => c.i), name)
    for (const c of p.choices) assert.ok(lookOf(promptKind(p), c).title, `${name}: ${c.label}`)
  }
  assert.deepEqual(kinds, {
    ask: 'question',
    'ask-recommended': 'question',
    bash: 'permission',
    write: 'permission',
    plan: 'plan',
    'plan-exit': 'plan',
    trust: 'trust',
    multi: 'question',
    'multi-submit': 'question',
    'multi-toggled': 'question',
    'ask-wrapped': 'question',
    'long-bash-80': 'permission'
  })
})

test('the head: kind label and title', () => {
  assert.deepEqual(headOf(cc('ask'), 'question', null), { label: 'Question', title: 'Color' })
  assert.deepEqual(headOf(cc('bash'), 'permission', 'Remove the build cache'), { label: 'Bash command', title: 'Remove the build cache' })
  assert.deepEqual(headOf(cc('plan'), 'plan', null), { label: 'Plan', title: 'Ready to code?' })
  assert.deepEqual(headOf(cc('trust'), 'trust', null), { label: 'Folder trust', title: null })
})

test('permission choices: yes, always with its scope, no', () => {
  const [yes, always, auto, no] = cc('bash').choices.map((c) => lookOf('permission', c))
  assert.deepEqual(yes, { title: 'Yes', note: null, tone: 'yes', recommended: false })
  assert.equal(always.tone, 'always')
  assert.equal(always.title, 'Yes, always allow')
  assert.equal(always.note, 'Access to /home/demo/projects/acme/build from this project. No more prompts for these.')
  assert.deepEqual(auto, { title: 'Yes, and switch to auto mode', note: 'auto mode handles these prompts for you', tone: 'plain', recommended: false })
  assert.equal(no.tone, 'no')
  const write = cc('write').choices.map((c) => lookOf('permission', c))
  assert.equal(write[1].note, '(shift+tab)')
  assert.equal(write[2].tone, 'no')
  const agy = claudePromptToScreen(agyPermission('p', { name: 'run_command', args: { CommandLine: 'ls' } }, false))!
  const a = agy.choices.map((c) => lookOf('permission', c))
  assert.deepEqual(a.map((l) => l.tone), ['yes', 'always', 'no', 'other'])
  assert.equal(a[1].note, 'For exactly this in this session. No more prompts for these.')
  const trust = cc('trust').choices.map((c) => lookOf('trust', c))
  assert.deepEqual(trust.map((l) => [l.title, l.tone]), [['No, exit', 'no'], ['Yes, I trust this folder', 'yes']])
  // Plan option 3 is feedback, not "Type something else".
  const plan = cc('plan').choices.map((c) => lookOf('plan', c))
  assert.deepEqual(plan.map((l) => l.tone), ['plain', 'plain', 'plain'])
  assert.deepEqual(plan[2], { title: 'Tell Claude what to change', note: 'shift+tab to approve with this feedback', tone: 'plain', recommended: false })
})

test('hint row in lower case, saying what the composer keys do', () => {
  assert.equal(hintOf(cc('bash')), '↑/↓ to move · enter or 1–4 to pick · esc to cancel')
  assert.equal(hintOf(cc('ask')), '↑/↓ to move · enter to pick · type below to answer · esc to cancel')
  assert.equal(hintOf(cc('multi')), '↑/↓ to move · enter to tick · type below to answer · esc to cancel')
  assert.equal(hintOf(cc('trust')), '↑/↓ to move · enter to pick · esc to cancel')
})

test('the highlight moves over the rows and stops at the ends', () => {
  const rows = [0, 1, 2, 3]
  assert.equal(moveHi(null, 1, rows), 0)
  assert.equal(moveHi(null, -1, rows), 3)
  assert.equal(moveHi(0, 1, rows), 1)
  assert.equal(moveHi(3, 1, rows), 3)
  assert.equal(moveHi(0, -1, rows), 0)
  assert.equal(moveHi(9, 1, rows), 0)
  assert.equal(moveHi(null, 1, []), null)
})

test('composer keys: Enter picks only a highlighted row, never on its own or held', () => {
  const rows = [0, 1, 2, 3]
  assert.equal(composerKey({ key: 'Enter' }, null, rows), null)
  assert.deepEqual(composerKey({ key: 'ArrowDown' }, null, rows), { move: 0 })
  assert.deepEqual(composerKey({ key: 'ArrowDown' }, 0, rows), { move: 1 })
  assert.deepEqual(composerKey({ key: 'ArrowUp' }, null, rows), { move: 3 })
  assert.deepEqual(composerKey({ key: 'Enter' }, 1, rows), { pick: 1 })
  assert.deepEqual(composerKey({ key: 'Enter', repeat: true }, 1, rows), { move: 1 })
  assert.equal(composerKey({ key: 'Enter', shiftKey: true }, 1, rows), null)
  assert.equal(composerKey({ key: 'Enter' }, 7, rows), null)
  assert.equal(composerKey({ key: 'ArrowDown', shiftKey: true }, 0, rows), null)
  assert.equal(composerKey({ key: '1' }, null, rows), null)
  assert.equal(composerKey({ key: 'a' }, 2, rows), null)
})

test('card keys: arrows move the focus, digits pick, Escape cancels', () => {
  const p = cc('bash')
  assert.deepEqual(cardKey({ key: 'ArrowDown' }, 0, p), { focus: 1 })
  assert.deepEqual(cardKey({ key: 'ArrowUp' }, 0, p), { focus: 0 })
  assert.deepEqual(cardKey({ key: 'End' }, 0, p), { focus: 3 })
  assert.deepEqual(cardKey({ key: 'Home' }, 3, p), { focus: 0 })
  assert.deepEqual(cardKey({ key: '3' }, 0, p), { pick: 2 })
  assert.equal(cardKey({ key: '3', repeat: true }, 0, p), null)
  assert.equal(cardKey({ key: '7' }, 0, p), null)
  assert.deepEqual(cardKey({ key: 'Escape' }, 0, p), { cancel: true })
  assert.equal(cardKey({ key: 'Enter' }, 0, p), null)
  assert.equal(cardKey({ key: 'c', ctrlKey: true }, 0, p), null)
  // A multi-select's Submit is a stop too.
  const m = cc('multi')
  assert.deepEqual(cardKey({ key: 'End' }, 0, m), { focus: m.choices.find((c) => c.submit)!.i })
  // The trust prompt has no digits.
  assert.equal(cardKey({ key: '1' }, 0, cc('trust')), null)
})

test('a prompt keeps its key while the cursor moves and boxes tick', () => {
  assert.equal(promptKey(cc('multi-submit')), promptKey(cc('multi-toggled')))
  assert.notEqual(promptKey(cc('ask')), promptKey(cc('multi')))
  assert.equal(promptKey(null), '')
})

test('a choice wrapped on a narrow screen reads on into its note', () => {
  const c = { i: 1, n: '2', checked: null, other: false, submit: false }
  assert.deepEqual(lookOf('permission', { ...c, label: 'Yes, and always allow access to', desc: '/home/demo/projects/acme/build from this project' }), {
    title: 'Yes, always allow',
    note: 'Access to /home/demo/projects/acme/build from this project. No more prompts for these.',
    tone: 'always',
    recommended: false
  })
  assert.equal(lookOf('permission', { ...c, label: 'Yes, and switch to auto mode · auto mode', desc: 'handles these prompts for you' }).note, 'auto mode handles these prompts for you')
  assert.equal(lookOf('permission', { ...c, label: "Yes, and don't ask again", desc: null }).note, 'No more prompts for these.')
})

test('the body without rules, extra blank rows and shared indent', () => {
  assert.deepEqual(bodyLines([" Here is Claude's plan:", '', ' Plan: add a greeting', '', '', '   1. Add it', '─'.repeat(40)]), [
    "Here is Claude's plan:",
    '',
    'Plan: add a greeting',
    '',
    '  1. Add it'
  ])
  assert.deepEqual(bodyLines([]), [])
})

test('a permission with a free answer stays a permission, and its digits pick; a question types them', () => {
  const ask = claudePromptToScreen(buildPermissionPrompt('p', 'Bash', { command: 'ls' }, { hasSuggestions: true }))!
  assert.equal(promptKind(ask), 'permission')
  assert.equal(digitsType(ask), false)
  assert.match(hintOf(ask), /enter or 1–3 to pick · type below to answer/)
  const question = claudePromptToScreen(buildQuestionPrompt('q', [{ question: 'Tea?', options: [{ label: 'Yes' }] }], 0, new Set()))!
  assert.equal(promptKind(question), 'question')
  assert.equal(digitsType(question), true)
})
