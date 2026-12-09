// Matching a permission prompt to the call it is about in the transcript (shared/pending.mts).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { claudeParser } from '../daemon/transcript.mts'
import { callDetail, fits, matchCall } from '../shared/pending.mts'
import type { TranscriptItem } from '../shared/protocol.ts'
import { readScreen } from '../shared/screen.mts'

const fx = (name: string): string[] =>
  JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8')) as string[]
const prompt = (name: string) => readScreen(fx(name)).prompt!
const LONG = readFileSync(new URL('fixtures/long-bash-command.txt', import.meta.url), 'utf8')

let n = 0
const at = (): string => `2026-01-01T10:00:${String(n++).padStart(2, '0')}.000Z`
const use = (id: string, command: string, description?: string): object => ({
  type: 'assistant',
  uuid: `u-${id}`,
  timestamp: at(),
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...(description ? { description } : {}) } }] }
})
const result = (id: string): object => ({
  type: 'user',
  uuid: `r-${id}`,
  timestamp: at(),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }
})
/** JSONL records through the transcript parser, as the daemon reads them. */
const items = (recs: object[], sidechain = false): TranscriptItem[] => {
  const parse = claudeParser({ sidechain })
  return recs.flatMap((r) => parse(JSON.stringify(sidechain ? { ...r, isSidechain: true } : r)))
}

for (const cols of [80, 120])
  test(`a cut prompt at ${cols} columns gets the whole command and its description`, () => {
    const p = prompt(`long-bash-${cols}`)
    assert.equal(p.cut, true)
    assert.equal(p.body.at(-1), 'EOF')
    const main = items([use('t1', 'ls build', 'List builds'), result('t1'), use('t2', LONG, 'Clean old build caches')])
    const call = matchCall(p, main)
    assert.deepEqual(call, { description: 'Clean old build caches', command: LONG, agent: null })
    assert.equal(callDetail(call!), 'Clean old build caches')
  })

test('the description row on screen is no part of the command', () => {
  const p = prompt('scroll-one-line')
  assert.equal(p.body[0], 'Clean old build caches')
  assert.ok(fits(p, { description: 'Clean old build caches', command: LONG }))
  assert.equal(matchCall(p, items([use('t1', LONG, 'Clean old build caches')]))?.command, LONG)
})

test('of two pending calls the one whose text is on screen', () => {
  const p = prompt('long-bash-80')
  const main = items([use('a', LONG, 'Clean old build caches'), use('b', 'npm test', 'Run the tests')])
  assert.equal(matchCall(p, main)?.command, LONG)
})

test('a call that has its result is no longer asked about', () => {
  const p = prompt('long-bash-80')
  assert.equal(matchCall(p, items([use('a', LONG), result('a')])), null)
})

test('nothing pending: no call, the card shows the screen', () => {
  assert.equal(matchCall(prompt('long-bash-80'), []), null)
  assert.equal(matchCall(prompt('long-bash-80'), items([use('a', 'npm test')])), null)
})

test('a prompt from an agent takes the call from that agent’s transcript', () => {
  const p = prompt('subagent-bash')
  assert.equal(p.from, 'the general-purpose agent')
  const cmd = 'find build -name "*.tmp" -delete; rm -rf "$CACHE_DIR"/old'
  // The main thread waits on the Agent call; its own pending calls are not what the agent asks about.
  const main = items([use('m', cmd, 'Clear temp files')])
  const agents = [
    { type: 'Explore', items: items([use('x', cmd, 'Clear temp files')], true) },
    { type: 'general-purpose', items: items([use('g', cmd, 'Clear temp files')], true) }
  ]
  assert.deepEqual(matchCall(p, main, agents), { description: 'Clear temp files', command: cmd, agent: 'general-purpose' })
  assert.equal(matchCall(p, main, []), null)
})

test('a background agent without a type takes any agent’s call that fits', () => {
  const p = prompt('background-cut-80')
  assert.equal(p.from, 'a background agent')
  const agents = [{ type: 'general-purpose', items: items([use('g', LONG, 'Clean old build caches')], true) }]
  assert.equal(matchCall(p, [], agents)?.agent, 'general-purpose')
})

test('a write prompt is not a command', () => {
  assert.equal(matchCall(prompt('write-permission'), items([use('a', 'hi there')])), null)
})

test('the list line without a description is the command’s first line', () => {
  assert.equal(callDetail({ description: null, command: '\n  git status\ngit diff' }), 'git status')
})

test('a recorded prompt whose description row is worded otherwise still fits its command', () => {
  const p = prompt('bash-permission')
  assert.equal(p.body[0], 'Write current date into now.txt')
  assert.ok(fits(p, { description: 'Save the date', command: 'date > now.txt' }))
  assert.ok(!fits(p, { description: 'Save the date', command: 'date > then.txt' }))
})

test('no screen matches a pending call it does not show', () => {
  const dir = new URL('fixtures/', import.meta.url)
  const names = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
  assert.ok(names.length > 10)
  const main = items([use('a', 'ls', 'List files'), use('b', 'npm test', 'Run the tests')])
  const agents = [{ type: 'general-purpose', items: items([use('c', 'git status', 'Show status')], true) }]
  for (const name of names) {
    const p = readScreen(fx(name)).prompt
    if (p) assert.equal(matchCall(p, main, agents), null, name)
  }
})

test('a short command on screen takes the call that is it, not one that holds it', () => {
  const p = prompt('bash-permission')
  const main = items([use('a', 'date > now.txt', 'Write current date into now.txt'), use('b', 'cat now.txt; date > now.txt.bak', 'Back up')])
  assert.equal(matchCall(p, main)?.command, 'date > now.txt')
  // A call that only holds the screen's command is not the one asked about.
  assert.equal(matchCall(p, items([use('b', 'cat now.txt; date > now.txt.bak')])), null)
})

test('a cut prompt that lost its agent row finds the call in a subagent', () => {
  const p = prompt('long-bash-80')
  assert.equal(p.from, null)
  const agents = [{ type: 'general-purpose', items: items([use('g', LONG, 'Clean old build caches')], true) }]
  assert.equal(matchCall(p, items([use('m', 'npm test')]), agents)?.agent, 'general-purpose')
})
