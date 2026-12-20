import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PHONE_APPROVAL_PATH, PHONE_SESSION_PATH } from './ownerphone.js'

test('a paired phone reaches a linked server only on the routes it may use on its own sessions', () => {
  const B = '/api/claude-code/sessions/s1'
  for (const p of ['events', 'events/stream', 'approval', 'send', 'steer', 'model', 'interrupt', 'send-held', 'queued/12', 'tool-images/a.png', 'media/b.pdf']) assert.ok(PHONE_SESSION_PATH.test(`${B}/${p}`), p)
  for (const p of ['stop', 'git/push', 'file', 'bash', 'shells', 'resume', 'queued/x', 'events/../stop', '']) assert.ok(!PHONE_SESSION_PATH.test(`${B}/${p}`), p)
  assert.ok(PHONE_APPROVAL_PATH.test('/api/approvals/abc/resolve'))
  assert.ok(!PHONE_APPROVAL_PATH.test('/api/approvals/abc/make-rule'))
})
