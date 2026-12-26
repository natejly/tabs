import assert from 'node:assert/strict'
import test from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { connectionStep, planEntryToast, planNoticeEvent } from '../renderer/src/lib/chatToasts'
import { visibleEntry } from '../renderer/src/lib/visibility'

const NOW = 1_000_000
const ctx = { viewed: true, inChat: false, startedAt: NOW - 60_000, dev: false, canRetry: true }
const entry = (body: Entry['body'], over: Partial<Entry> = {}): Entry => ({ seq: 1, updatedSeq: 1, entryId: 'e1', agentId: 'a', sessionId: 's', body, createdAt: NOW - 1000, ...over })

test('a status notice is a toast, an inline one is not', () => {
  const p = planEntryToast(entry({ kind: 'notice', text: 'The model stopped answering. Trying once more.' }), ctx, NOW)
  assert.equal(p?.kind, 'status')
  assert.equal(planEntryToast(entry({ kind: 'notice', text: 'Stopped by you.' }), ctx, NOW), null)
})

test('the same wording keeps one toast id (repeats coalesce)', () => {
  const a = planEntryToast(entry({ kind: 'notice', text: 'The model stopped answering. Trying once more.' }, { entryId: 'x' }), ctx, NOW)
  const b = planEntryToast(entry({ kind: 'notice', text: 'The model stopped answering. Trying once more.' }, { entryId: 'y' }), ctx, NOW)
  assert.equal(a?.id, b?.id)
})

test('history, replays and chats off screen never toast', () => {
  const n = entry({ kind: 'error', message: 'Out of credit' })
  assert.equal(planEntryToast(n, { ...ctx, viewed: false }, NOW)?.kind, undefined)
  assert.equal(planEntryToast(entry(n.body, { createdAt: NOW - 120_000 }), ctx, NOW), null)
  assert.equal(planEntryToast(entry(n.body, { createdAt: NOW - 40_000 }), ctx, NOW), null)
  assert.equal(planNoticeEvent({ agentId: 'a', sessionId: 's', key: 'k', text: 'x' }, false), null)
})

test('a failure whose line is on screen in the chat is no toast as well', () => {
  assert.equal(planEntryToast(entry({ kind: 'error', message: 'Out of credit' }), { ...ctx, inChat: true }, NOW), null)
})

test('an error toast offers Try again for a generic failure and Open settings for a missing background model', () => {
  const generic = planEntryToast(entry({ kind: 'error', message: 'Model error (400): invalid_request_error', code: 'api_error' }), ctx, NOW)
  assert.deepEqual([generic?.kind, generic && 'action' in generic ? generic.action : 'x'], ['error', 'retry'])
  const noRetry = planEntryToast(entry({ kind: 'error', message: 'Model error (400): invalid_request_error', code: 'api_error' }), { ...ctx, canRetry: false }, NOW)
  assert.ok(noRetry && !('action' in noRetry))
  const fix = planEntryToast(entry({ kind: 'error', message: 'Needs a model', code: 'needs_unattended_model' }), ctx, NOW)
  assert.equal(fix && 'action' in fix ? fix.action : 'x', 'settings')
  const plain = planEntryToast(entry({ kind: 'error', message: 'You are out of credit.' }), ctx, NOW)
  assert.equal(plain && plain.text, 'You are out of credit.')
})

test('actionable and conversational entries are never planned as toasts', () => {
  for (const b of [
    { kind: 'user_message', text: 'hi', initiator: 'user' },
    { kind: 'assistant_text', text: 'hello', streaming: false },
    { kind: 'notice', text: 'Google needs you to sign in again for a@b.c ([Reconnect](boathouse://connect/google)).' },
  ] as Entry['body'][]) assert.equal(planEntryToast(entry(b), ctx, NOW), null)
})

test('old status rows are hidden from the chat; history notices and errors stay', () => {
  const status = entry({ kind: 'notice', text: 'Studio Mac is offline. Running on MacBook instead.' })
  assert.equal(visibleEntry(status, false), false)
  assert.equal(visibleEntry(status, true), true) // Dev mode keeps everything
  assert.equal(visibleEntry(entry({ kind: 'notice', text: 'Stopped by you.' }), false), true)
  assert.equal(visibleEntry(entry({ kind: 'error', message: 'x' }), false), true)
})

test('connection toast: down once, up once, nothing in between', () => {
  assert.equal(connectionStep(false, true), 'down')
  assert.equal(connectionStep(true, true), 'none')
  assert.equal(connectionStep(true, false), 'up')
  assert.equal(connectionStep(false, false), 'none')
})

test('a notice with a message id shows in the chosen language, with the English text as the fallback', async () => {
  const { setLocale } = await import('../shared/i18n')
  const n = { agentId: 'a', sessionId: 's', key: 'k', text: 'x was unavailable, so this reply used y.', msg: { id: '{from} was unavailable, so this reply used {to}.', args: { from: 'x', to: 'y' } } }
  assert.equal(planNoticeEvent(n, true)?.text, 'x was unavailable, so this reply used y.')
  setLocale('en-XA')
  try { assert.match(planNoticeEvent(n, true)!.text, /^\[.*ƀ|^\[/) ; assert.notEqual(planNoticeEvent(n, true)!.text, n.text) } finally { setLocale('en') }
  assert.equal(planNoticeEvent({ ...n, msg: undefined }, true)?.text, n.text)
})
