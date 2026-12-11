// Clarify before start, the pure parts (shared/clarify.mts and the classifier's answer): questions and notes read
// leniently, the Clarified block, the settings, the held start for a lead's chat, and the board marks.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ASK_DEFAULTS, clarifiedLines, isHeld, notesLine, parseAsk, parseNotes, parseQuestions, ticketWords, withClarified } from '../shared/clarify.mts'
import { classifyInput, MODEL_CHOICE_DEFAULTS, parseClassified, parseModelChoice, patchModelChoice } from '../shared/model-choice.mts'
import { heldHelper, startedHelper } from '../shared/helper-card.mts'
import { startsDue } from '../shared/manager-auto.mts'
import { ticketStartDue } from '../shared/manager.mts'
import { researchIndex, sectionLinks } from '../daemon/classify.mts'

test('questions: at most four, cleaned, options capped; anything broken is left out', () => {
  assert.deepEqual(parseQuestions(undefined), [])
  assert.deepEqual(parseQuestions('which one?'), [])
  const q = parseQuestions([
    { q: '  Which  platforms\u0007 first? ', options: ['Windows', 'Linux', 'Linux', 'macOS', 'Web'] },
    'Keep the old save format?',
    { question: 'Who reads it?' },
    { q: '' },
    { q: 'Keep the old save format?' },
    42,
    { q: 'What counts as done?', options: 'all' },
    { q: 'A fifth one' }
  ])
  assert.deepEqual(q, [
    { q: 'Which platforms first?', options: ['Windows', 'Linux', 'macOS'] },
    { q: 'Keep the old save format?', options: [] },
    { q: 'Who reads it?', options: [] },
    { q: 'What counts as done?', options: [] }
  ])
  assert.equal(parseQuestions([{ q: 'x'.repeat(400) }])[0].q.length, 160)
})

test('the classifier answer keeps its tier when the questions are broken, and reads notes only from the list it got', () => {
  assert.deepEqual(parseClassified('{"tier":"light","label":"docs","reason":"typo","questions":"none"}'), { tier: 'light', label: 'docs', reason: 'typo', questions: [], notes: [] })
  const r = parseClassified(
    '{"tier":"standard","label":"new-feature","reason":"open design","questions":[{"q":"Grid or list?","options":["Grid","List"]}],"notes":["./docs/research/inventory.md","/etc/passwd","docs/research/x.md"]}',
    ['docs/research/inventory.md', 'docs/research/combat.md']
  )!
  assert.deepEqual(r.questions, [{ q: 'Grid or list?', options: ['Grid', 'List'] }])
  assert.deepEqual(r.notes, ['docs/research/inventory.md'])
  assert.deepEqual(parseNotes(['a.md', 'b.md', 'c.md'], ['a.md', 'b.md', 'c.md']), ['a.md', 'b.md'])
  assert.deepEqual(parseNotes(['a.md'], []), [])
})

test('the research index goes to the call with its instruction; no index, no extra text', () => {
  const plain = classifyInput({ brief: 'Add a dash', signals: null, history: [] })
  assert.doesNotMatch(plain, /Research notes|"notes"/)
  const withIndex = classifyInput({ brief: 'Add a dash', signals: null, history: [], notes: ['docs/research/input.md'] })
  assert.match(withIndex, /Research notes in this folder \(paths\):\n- docs\/research\/input\.md\nIf one or two/)
})

test('answers become a Clarified block under the brief; empty ones are left out', () => {
  const qs = [
    { q: 'Which platforms?', options: [] },
    { q: 'Keep old saves?', options: [] },
    { q: 'Deadline?', options: [] }
  ]
  const lines = clarifiedLines(qs, ['Windows and Linux', '  ', 'Friday'])
  assert.equal(lines, '- Which platforms? Windows and Linux\n- Deadline? Friday')
  assert.equal(withClarified('Port the game.\n', lines), 'Port the game.\n\nClarified:\n- Which platforms? Windows and Linux\n- Deadline? Friday')
  assert.equal(withClarified('Port the game.', ''), 'Port the game.')
  assert.equal(withClarified('', '- a? b'), 'Clarified:\n- a? b')
  assert.equal(clarifiedLines(qs, []), '')
  assert.equal(notesLine(['a.md', 'b.md']), 'Relevant notes: a.md, b.md')
  assert.equal(notesLine([]), '')
})

test('settings: on for New session and board starts, off for helpers; patch checks names and values', () => {
  assert.deepEqual(ASK_DEFAULTS, { newSession: true, helpers: false, board: true })
  assert.deepEqual(parseAsk({ helpers: true, newSession: 'yes' }), { newSession: true, helpers: true, board: true })
  assert.deepEqual(parseModelChoice({}).ask, ASK_DEFAULTS)
  const p = patchModelChoice(MODEL_CHOICE_DEFAULTS, { ask: { newSession: false } })
  assert.deepEqual(p.ask, { newSession: false, helpers: false, board: true })
  assert.deepEqual(MODEL_CHOICE_DEFAULTS.ask, ASK_DEFAULTS, 'the defaults are not changed by a patch')
  assert.throws(() => patchModelChoice(p, { ask: { everywhere: true } }), /no setting everywhere/)
  assert.throws(() => patchModelChoice(p, { ask: { helpers: 1 } }), /true or false/)
})

test('a held start_helper result: questions for the card, no helper id', () => {
  const text = JSON.stringify({ started: false, why: 'Not started', questions: [{ q: 'Which branch?', options: ['main'] }] })
  assert.deepEqual(heldHelper({ ok: true, text }), [{ q: 'Which branch?', options: ['main'] }])
  assert.equal(startedHelper({ ok: true, text }), null)
  // agy puts lines around a result.
  assert.deepEqual(heldHelper({ ok: true, text: `Tool result:\n${text}\n` }), [{ q: 'Which branch?', options: ['main'] }])
  assert.equal(heldHelper({ ok: true, text: JSON.stringify({ id: '1f0e6b1c-0000-4000-8000-000000000000', name: 'x' }) }), null)
  assert.equal(heldHelper({ ok: false, text }), null)
  assert.ok(isHeld({ held: 'clarify', check: 'c1', questions: [] }))
  assert.ok(!isHeld({ id: 'x' }))
})

test('a ticket held for its questions is not offered again by Auto or the column rule', () => {
  const t = { key: 'ACME-7', summary: 'Inventory', column: 'Ready', tracker: 'acme' }
  assert.equal(startsDue([t], 'Ready', [], new Set(), new Set(), 3).length, 1)
  assert.equal(startsDue([t], 'Ready', [], new Set(['clarify:ACME-7']), new Set(), 3).length, 0)
  const moved = { kind: 'moved' as const, key: 'ACME-7', summary: 'Inventory', column: 'Ready', dir: '/tmp/acme', tracker: 'acme', from: 'Backlog', at: 0 }
  assert.equal(ticketStartDue(moved as never, 'Ready', [], new Set()), 'ticketStart:ACME-7')
  assert.equal(ticketStartDue(moved as never, 'Ready', [], new Set(['clarify:ACME-7'])), null)
})

test('research notes: files under a research folder and the links of a README research section, names only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'larp-clarify-'))
  try {
    mkdirSync(join(dir, 'docs', 'research'), { recursive: true })
    mkdirSync(join(dir, 'spec', 'notes'), { recursive: true })
    writeFileSync(join(dir, 'docs', 'research', 'combat.md'), '# c\n')
    writeFileSync(join(dir, 'docs', 'research', 'chart.png'), '')
    writeFileSync(join(dir, 'spec', 'notes', 'saves.md'), '# s\n')
    writeFileSync(join(dir, 'spec', 'notes', 'other.md'), '# o\n')
    writeFileSync(
      join(dir, 'spec', 'README.md'),
      '# Spec\n\n## Recherche\n\n- [Saves](notes/saves.md)\n- `notes/missing.md`\n- [web](https://example.com/x.md)\n- [up](../../outside.md)\n\n## Plan\n\n- [Other](notes/other.md)\n'
    )
    assert.deepEqual(await researchIndex(dir), ['docs/research/combat.md', 'spec/notes/saves.md'])
    assert.deepEqual(sectionLinks('## Research\n[a](a.md)\n### Sub\n`b/c.md`\n## Next\n[d](d.md)'), ['a.md', 'b/c.md'])
    assert.deepEqual(await researchIndex(join(dir, 'nowhere')), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a ticket start keeps what follows /ticket KEY, such as a Clarified block, under the ticket text', () => {
  assert.equal(ticketWords('/ticket ACME-21', 'ACME-21'), '')
  assert.equal(ticketWords('/ticket ACME-21\n\nClarified:\n- Grid or list? Grid', 'ACME-21'), 'Clarified:\n- Grid or list? Grid')
  assert.equal(ticketWords('/ticket ACME-210 more', 'ACME-21'), null)
  assert.equal(ticketWords('Fix the label', 'ACME-21'), null)
  assert.equal(ticketWords('/ticket ACME-21', undefined), null)
})
