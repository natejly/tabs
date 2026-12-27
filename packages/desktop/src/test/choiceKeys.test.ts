import assert from 'node:assert/strict'
import { test } from 'node:test'
import { choiceIndex, enterSend, isApproveKey } from '../renderer/src/lib/choiceKeys'

test('number keys answer a choice card: 1 is the first option, never while typing, with a modifier, or past the list', () => {
  assert.equal(choiceIndex({ key: '1' }, 3, false), 0)
  assert.equal(choiceIndex({ key: '3' }, 3, false), 2)
  assert.equal(choiceIndex({ key: '4' }, 3, false), null)
  assert.equal(choiceIndex({ key: '0' }, 3, false), null)
  assert.equal(choiceIndex({ key: 'a' }, 3, false), null)
  assert.equal(choiceIndex({ key: '1' }, 3, true), null)
  assert.equal(choiceIndex({ key: '1', metaKey: true }, 3, false), null)
  assert.equal(choiceIndex({ key: '2', ctrlKey: true }, 3, false), null)
  assert.equal(choiceIndex({ key: '2', altKey: true }, 3, false), null)
  assert.equal(choiceIndex({ key: '2', isComposing: true }, 3, false), null)
})

test('isApproveKey: Cmd+Enter on the Mac, Ctrl+Enter elsewhere, never the other platform\'s modifier', () => {
  const k = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean }>) => ({ key: 'Enter', metaKey: false, ctrlKey: false, ...o })
  assert.equal(isApproveKey(k({ metaKey: true }), true), true)
  assert.equal(isApproveKey(k({ ctrlKey: true }), true), false) // Ctrl+Enter on a Mac is not it
  assert.equal(isApproveKey(k({ metaKey: true, ctrlKey: true }), true), false)
  assert.equal(isApproveKey(k({ ctrlKey: true }), false), true)
  assert.equal(isApproveKey(k({ metaKey: true }), false), false) // Super+Enter elsewhere
  assert.equal(isApproveKey(k({}), true), false)
  assert.equal(isApproveKey(k({ key: 'a', metaKey: true }), true), false)
})

test('enterSend: only the platform\'s own modifier sends now; the other one is a plain Enter', () => {
  const e = (o: object) => ({ key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, ...o })
  assert.equal(enterSend(e({}), true, false), 'steer')
  assert.equal(enterSend(e({ metaKey: true }), true, false), 'now')
  assert.equal(enterSend(e({ ctrlKey: true }), true, false), 'steer', 'Ctrl+Enter on a Mac is not send-now')
  assert.equal(enterSend(e({ ctrlKey: true }), false, false), 'now')
  assert.equal(enterSend(e({ metaKey: true }), false, false), 'steer', 'Super+Enter off the Mac is not send-now')
  assert.equal(enterSend(e({ metaKey: true, altKey: true }), true, false), 'parallel')
  assert.equal(enterSend(e({ ctrlKey: true, altKey: true }), false, false), 'parallel')
  assert.equal(enterSend(e({ ctrlKey: true, altKey: true }), true, true), 'queue', 'a wrong-platform Ctrl with Alt in dev mode is just Alt+Enter')
  assert.equal(enterSend(e({ altKey: true }), true, true), 'queue')
  assert.equal(enterSend(e({ altKey: true }), true, false), 'steer')
})

test('lastShown skips elements inside a hidden (kept-alive or parked) view', async () => {
  const { lastShown } = await import('../renderer/src/lib/choiceKeys')
  const el = (hidden: boolean) => ({ closest: (s: string) => (s === '[hidden]' && hidden ? {} : null) })
  const [a, b, c] = [el(false), el(false), el(true)]
  assert.equal(lastShown([a, b, c]), b) // the newest card is in a hidden chat: the newest shown one answers
  assert.equal(lastShown([c]), undefined)
  assert.equal(lastShown([]), undefined)
})

test('lastShown skips a card that is folding away, so the next key goes to the one before it', async () => {
  const { lastShown } = await import('../renderer/src/lib/choiceKeys')
  const el = (inert: boolean) => ({ closest: (s: string) => (inert && s === '[inert]' ? {} : null) })
  const [waiting, answered] = [el(false), el(true)]
  assert.equal(lastShown([waiting, answered]), waiting)
  assert.equal(lastShown([answered]), undefined)
})
