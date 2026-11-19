import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeBanner, codeNoteTarget, validCodeNote } from './logic'

test('a codenote frame is checked before it reaches the lock screen', () => {
  const ok = { sessionId: 's1', agentId: 'a1', kind: 'needs', ask: 'approval', title: 'T', text: 'Needs your approval: T' }
  assert.deepEqual(validCodeNote(ok), ok)
  assert.equal(validCodeNote(null), null)
  assert.equal(validCodeNote({ ...ok, kind: 'rm' }), null)
  assert.equal(validCodeNote({ ...ok, sessionId: '' }), null)
  assert.equal(validCodeNote({ ...ok, agentId: 5 }), null)
  const long = validCodeNote({ ...ok, text: `a\n\nb ${'x'.repeat(500)} sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789` })!
  assert.ok(long.text.length <= 140)
  assert.ok(!long.text.includes('\n'))
})

test('clicking a coding note opens that session tab', () => {
  assert.equal(codeNoteTarget({ agentId: 'a1', sessionId: 's1' }), 'code:a1/s1')
})

test('the global Notifications switch holds banners back; a toast or silence is never a banner', () => {
  assert.equal(codeBanner(true, 'native'), true)
  assert.equal(codeBanner(undefined, 'native'), true)
  assert.equal(codeBanner(false, 'native'), false)
  assert.equal(codeBanner(true, 'toast'), false)
  assert.equal(codeBanner(true, 'none'), false)
})
