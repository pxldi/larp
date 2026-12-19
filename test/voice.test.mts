import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insertAt } from '../shared/voice.mts'

test('insertAt: at the cursor, spaces where words would touch', () => {
  assert.deepEqual(insertAt('', 0, 0, 'Hallo Welt'), { value: 'Hallo Welt', caret: 10 })
  assert.deepEqual(insertAt('Bitte', 5, 5, 'prüfe das'), { value: 'Bitte prüfe das', caret: 15 })
  assert.deepEqual(insertAt('Bitte  danach', 6, 6, 'prüfe'), { value: 'Bitte prüfe danach', caret: 11 })
  assert.deepEqual(insertAt('ab', 1, 1, 'X'), { value: 'a X b', caret: 3 })
  // Over a selection.
  assert.deepEqual(insertAt('alt neu', 0, 3, 'jung'), { value: 'jung neu', caret: 4 })
})
