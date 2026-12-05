// The six-state report is a pure mapping over a work record's own facts (ADR-018).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REPORT_STATES, reportOf } from '../src/host/work-report.js'

const verified = evidenceIds => ({ state: 'open', attempt: { id: 'a1', status: 'working' }, verification: { state: 'verified', evidenceIds }, evidence: [] })

test('every state the report may carry is one of the six', () => {
  assert.deepEqual([...REPORT_STATES], ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'])
})

test('an open work under way is progress', () => {
  assert.deepEqual(reportOf({ state: 'open', verification: { state: 'pending' } }), { state: 'progress' })
})

test('a paused work and a work waiting on its caller are waiting, with a reason', () => {
  assert.deepEqual(reportOf({ state: 'paused', paused: { reason: 'Waiting for the user.' } }), { state: 'waiting', reason: 'Waiting for the user.' })
  assert.deepEqual(reportOf({ state: 'need_input', question: 'Which file?' }), { state: 'waiting', reason: 'Which file?' })
})

test('a verified work with evidence is ready and carries the count', () => {
  assert.deepEqual(reportOf(verified(['e1', 'e2'])), { state: 'ready', evidence: 2 })
  assert.deepEqual(reportOf({ ...verified([]), evidence: [{ attemptId: 'a1' }] }), { state: 'ready', evidence: 1 })
})

test('a ready work without evidence is waiting, and says why', () => {
  assert.deepEqual(reportOf({ ...verified([]), evidence: [] }), { state: 'waiting', reason: 'A ready report needs evidence, and this work has none yet.' })
})

test('acceptance that needs a review is blocked, with the recorded reason', () => {
  assert.deepEqual(reportOf({ state: 'needs-review', verification: { state: 'needs-review', reason: 'Check tests failed.' } }), { state: 'blocked', reason: 'Check tests failed.' })
})

test('a failed attempt is failed', () => {
  assert.deepEqual(reportOf({ state: 'open', attempt: { id: 'a1', status: 'failed' } }), { state: 'failed', reason: 'The work failed.' })
})

test('a cancelled work is dropped', () => {
  assert.deepEqual(reportOf({ status: 'cancelled', reason: 'The user stopped it.' }), { state: 'dropped', reason: 'The user stopped it.' })
})

test('a non-record maps to nothing', () => {
  assert.equal(reportOf(undefined), undefined)
  assert.equal(reportOf(null), undefined)
})
