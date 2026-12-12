// Advisor calls: read from the transcript's server blocks, shown as a chat row of their own.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLines } from '../daemon/transcript.mts'
import { advisorLook } from '../shared/advisor.mts'
import { chatRows } from '../shared/chat.mts'
import { modelName } from '../shared/model-choice.mts'

let n = 0
const rec = (sec: number, block: object): string =>
  JSON.stringify({
    type: 'assistant',
    uuid: `a${++n}`,
    isSidechain: false,
    timestamp: new Date(Date.UTC(2026, 11, 12, 10, 0, sec)).toISOString(),
    advisorModel: 'claude-fable-5-2',
    message: { role: 'assistant', content: [block] }
  })
const ask = (sec: number, id: string): string => rec(sec, { type: 'server_tool_use', id, name: 'advisor', input: {} })
const answer = (sec: number, id: string, content: object): string => rec(sec, { type: 'advisor_tool_result', tool_use_id: id, content })
const REVIEW = { type: 'advisor_redacted_result', encrypted_content: 'Esg' }
const text = (sec: number): string => rec(sec, { type: 'text', text: 'On with it.' })

const looks = (lines: string[], live = true): string[] =>
  chatRows(parseLines(lines)).rows.flatMap((r) => {
    if (r.k !== 'advisor') return []
    const a = advisorLook(r.calls, r.over, live)
    return [[a.state, a.title, a.model, a.detail, a.ms].join('|')]
  })

test('an advisor call runs, then says that it reviewed the conversation and how long it took', () => {
  assert.deepEqual(looks([ask(0, 's1')]), ['run|Asking the advisor|Fable 5.2||'])
  assert.deepEqual(looks([ask(0, 's1'), answer(42, 's1', REVIEW), text(43)]), ['ok|Advisor|Fable 5.2|reviewed the conversation|42000'])
})

test('an advisor error is a failed call with its reason', () => {
  const error = (error_code: string): string[] => looks([ask(0, 's1'), answer(1, 's1', { type: 'advisor_tool_result_error', error_code })])
  assert.deepEqual(error('overloaded'), ['err|Advisor failed|Fable 5.2|the model is overloaded|1000'])
  assert.deepEqual(error('new_reason'), ['err|Advisor failed|Fable 5.2|new reason|1000'])
})

test('tries without a result join the one after them; answered calls stay rows of their own', () => {
  assert.deepEqual(looks([ask(0, 's1'), ask(5, 's2'), ask(9, 's3')]), ['run|Asking the advisor|Fable 5.2|try 3|'])
  assert.equal(looks([ask(0, 's1'), ask(5, 's2'), answer(30, 's2', REVIEW)]).length, 1)
  assert.equal(looks([ask(0, 's1'), answer(5, 's1', REVIEW), ask(9, 's2')]).length, 2)
})

test('a call without a result stops running once the turn went on or the session is idle', () => {
  assert.deepEqual(looks([ask(0, 's1'), text(5)]), ['none|Advisor|Fable 5.2|gave no answer|'])
  assert.deepEqual(looks([ask(0, 's1')], false), ['none|Advisor|Fable 5.2|gave no answer|'])
})

test('a call cut off by the user stays ended when the session works on the next message', () => {
  const next = JSON.stringify({ type: 'user', uuid: 'u1', promptSource: 'typed', isSidechain: false, timestamp: '2026-12-12T10:01:00.000Z', message: { role: 'user', content: 'Do it differently.' } })
  assert.deepEqual(looks([ask(0, 's1'), next]), ['none|Advisor|Fable 5.2|gave no answer|'])
})

test('a model without a minor version has a readable name too', () => {
  assert.equal(modelName('claude-fable-5'), 'Fable 5')
  assert.equal(modelName('claude-fable-5-2'), 'Fable 5.2')
  assert.equal(modelName('claude-haiku-4-5-20251001'), 'Haiku 4.5')
  assert.equal(modelName('claude-opus-4-20250514'), 'Opus 4')
})
