import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ciOf, toPullRequest } from '../daemon/git.mts'

test('ciOf: running is pending, any failure fails, skipped passes, a manual check holds nothing', () => {
  assert.equal(ciOf([]), null)
  assert.deepEqual(ciOf([{ name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'b', status: 'IN_PROGRESS' }]), { state: 'pending', failing: [] })
  assert.deepEqual(ciOf([{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }, { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }]), { state: 'failed', failing: ['test'] })
  assert.deepEqual(ciOf([{ name: 'a', status: 'COMPLETED', conclusion: 'SKIPPED' }, { context: 'ci/x', state: 'SUCCESS' }]), { state: 'passed', failing: [] })
  assert.deepEqual(ciOf([{ name: 'deploy', status: 'WAITING' }, { name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }]), { state: 'passed', failing: [] })
  assert.deepEqual(toPullRequest({ number: 3, url: 'u', state: 'OPEN', statusCheckRollup: [{ name: 'a', status: 'COMPLETED', conclusion: 'FAILURE' }] }), { number: 3, url: 'u', state: 'open', ci: { state: 'failed', failing: ['a'] } })
  assert.deepEqual(toPullRequest({ number: 3, url: 'u', state: 'MERGED' }), { number: 3, url: 'u', state: 'merged' })
})
