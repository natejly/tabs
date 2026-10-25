import assert from 'node:assert/strict'
import { test } from 'node:test'
import { composerButtons, retryPayload, surfaceError } from '../renderer/src/lib/chatSend'
import { PLAIN_ERROR } from '../renderer/src/lib/visibility'

test('Stop stays while a reply is generating, including when the box has text', () => {
  assert.deepEqual(composerButtons(true, false), { stop: true, send: false })
  assert.deepEqual(composerButtons(true, true), { stop: true, send: true })
  assert.deepEqual(composerButtons(false, true), { stop: false, send: true })
  assert.deepEqual(composerButtons(false, false), { stop: false, send: true })
})

test('retry resends the same prompt once and does not describe the box', () => {
  const failed = { messageId: 'm1', text: 'hello', queue: true, box: 'typed later' }
  const again = retryPayload(failed)
  assert.equal(again.messageId, 'm1')
  assert.equal(again.text, 'hello')
  assert.equal(again.queue, false)
  assert.equal(again.box, 'typed later')
  assert.notEqual(again, failed)
})

test('send and load errors are a short sentence unless Dev mode is on', () => {
  assert.equal(surfaceError('connect ECONNREFUSED 127.0.0.1:4000', false), PLAIN_ERROR)
  assert.equal(surfaceError('No such session', false), PLAIN_ERROR)
  assert.equal(surfaceError('No such session', true), 'No such session')
  assert.equal(surfaceError('Stopped: the Bot repeated the same action', false), 'Stopped: the Bot repeated the same action')
})

test('trailing button is live voice while empty, Send once there is content', async () => {
  const { trailingButton } = await import('../renderer/src/lib/chatSend')
  assert.equal(trailingButton(false), 'voice')
  assert.equal(trailingButton(true), 'send')
})
