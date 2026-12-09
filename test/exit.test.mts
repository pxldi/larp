// A CLI process that ended on its own: which lines wusel keeps, when that is a failure, and the lead's note.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EARLY_MS, errorLine, exitHeadline, exitLines, exitNote, failedExit, startErrorNote } from '../shared/exit.mts'
import type { ExitInfo } from '../shared/protocol.ts'
import { isHelperNote } from '../shared/subsessions.mts'

const exit = (p: Partial<ExitInfo> = {}): ExitInfo => ({ code: 1, signal: null, at: '2026-12-09T10:00:00Z', afterMs: 1200, lines: [], ...p })

test('exit lines: blank runs cut to one, ends trimmed, the last 40 kept', () => {
  assert.deepEqual(exitLines(['', '  ', 'a  ', '', '', 'b', '', '']), ['a', '', 'b'])
  assert.deepEqual(exitLines(['x\u0007y']), ['xy'], 'control characters go')
  const many = Array.from({ length: 60 }, (_, i) => `line ${i}`)
  assert.deepEqual(exitLines(many), many.slice(20))
})

test('failed exit: a code other than 0, or a signal', () => {
  assert.equal(failedExit(null), false)
  assert.equal(failedExit(exit({ code: 0, afterMs: EARLY_MS + 1 })), false, 'a clean exit after work')
  assert.equal(failedExit(exit({ code: 0, afterMs: 500 })), false, '/exit right away is the user quitting')
  assert.equal(failedExit(exit({ code: 1, afterMs: 60_000 })), true)
  assert.equal(failedExit(exit({ code: null, signal: 9, afterMs: 60_000 })), true)
})

test('error line: the first that reads like an error, else the last line', () => {
  assert.equal(errorLine(['Welcome', 'Error: Settings file not found: /x.json', 'bye']), 'Error: Settings file not found: /x.json')
  assert.equal(
    errorLine(['No, exit', 'To go on, start again with the same flags but without --add-dir /c.']),
    'To go on, start again with the same flags but without --add-dir /c.'
  )
  assert.equal(errorLine(['', '  ']), null)
})

test('headline names the CLI, the code or signal, and how long it ran', () => {
  assert.equal(exitHeadline(exit()), 'Claude Code exited with code 1, 1 s after it started.')
  assert.equal(exitHeadline(exit({ code: null, signal: 15, afterMs: 300 }), 'agy'), 'Antigravity was ended by signal 15, under a second after it started.')
})

test('exit note: a helper note with the reason and the quoted terminal; escape sequences cannot get through', () => {
  const n = exitNote({ id: 'h1', name: 'DEMO-2', key: 'DEMO-2' }, exit({ lines: ['Starting', 'Error: bad \u001b[201~flag'] }))
  assert.ok(isHelperNote(n))
  assert.match(n, /"DEMO-2" \(h1\) exited at start: Claude Code exited with code 1/)
  assert.match(n, /The likely reason: "Error: bad \[201~flag"/)
  assert.ok(n.includes('> Starting\n> Error: bad [201~flag'))
  assert.ok(!n.includes('\u001b'))
  assert.match(exitNote({ id: 'h1', name: 'x', key: null }, exit({ afterMs: 90_000 })), /exited on its own: .* Its terminal showed nothing\./)
  assert.ok(isHelperNote(startErrorNote({ id: 'h2', name: 'DEMO-3', key: 'DEMO-3' }, "fatal: invalid reference: HEAD")))
})
