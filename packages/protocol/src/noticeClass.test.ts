import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyNotice, noticeKey } from './noticeClass.js'

test('transient status wordings are status', () => {
  for (const t of [
    'Claude Sonnet was unavailable, so this reply used GPT-5.',
    'The model stopped answering. Trying once more.',
    'The app restarted while the Bot was working. That turn was interrupted; the Bot is picking it up again.',
    'An image was too large and was removed from this conversation.',
    'Studio Mac is offline. Running on MacBook instead.',
    'Scout had 8 pages open and closed the oldest (Docs) to open another.',
    'Auto-saved to the Library as notes.md. Delete it there if you do not want it.',
    "This chat's model (gpt-x) is no longer connected, so Scout is using its own model. Pick another from the model chip.",
  ]) assert.equal(classifyNotice(t), 'status', t)
})

test('history and actionable notices stay inline', () => {
  for (const t of [
    'Stopped by you.',
    'The app restarted while the Bot was working. That turn was interrupted and is waiting for you.',
    'Google needs you to sign in again for a@b.c ([Reconnect](boathouse://connect/google)).',
    'The Bot did not send a new plan, so the plan is unchanged.',
    'Stopped after 40 tool rounds. Say "continue" and I\'ll pick up from here.',
    'Paused: many background jobs in a row. Say continue to keep going.',
    'The Bot finished without a reply. Try sending your message again.',
    'Routine "x" was due while the app was closed and was skipped.',
    "This model can't read images, so it didn't see the image you sent. Pick another model and send it again.",
    'New conversation',
  ]) assert.equal(classifyNotice(t), 'history', t)
})

test('noticeKey is stable per wording', () => {
  assert.equal(noticeKey('a'), noticeKey('a'))
  assert.notEqual(noticeKey('a'), noticeKey('b'))
})
