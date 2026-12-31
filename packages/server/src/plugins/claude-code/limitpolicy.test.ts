import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearLimited, limitKey, markLimited, refusedDelay, startModel } from './limitpolicy.js'

test('refused resumes back off 2, 5, 15 minutes, then stop', () => {
  assert.deepEqual([0, 1, 2, 3].map(refusedDelay), [120_000, 300_000, 900_000, undefined])
})
test('a new session takes the fallback only while its engine is out of usage and no model was asked for', () => {
  const o = { key: 'claude-code:default', fallback: 'sonnet', now: 1000 }
  assert.deepEqual(startModel(o), {})
  markLimited('claude-code:default', 5000)
  assert.deepEqual(startModel(o), { model: 'sonnet', usingFallback: { from: 'default', until: 5000 } })
  assert.deepEqual(startModel({ ...o, model: 'opus' }), { model: 'opus' })
  assert.deepEqual(startModel({ ...o, fallback: '' }), {})
  assert.deepEqual(startModel({ ...o, now: 6000 }), {}) // the limit lifted
  clearLimited('claude-code:default')
})
test('an account out of usage leaves the other accounts alone', () => {
  const key = (id?: string) => limitKey(id ? { engine: 'claude-code', profile: { id } } : {})
  markLimited(key('work'), 5000)
  assert.deepEqual(startModel({ key: key(), fallback: 'sonnet', now: 1000 }), {})
  assert.equal(startModel({ key: key('work'), fallback: 'sonnet', now: 1000 }).model, 'sonnet')
  clearLimited(key('work'))
})
