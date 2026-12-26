import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inFront, itemOfOpen } from '../renderer/src/plugins/showtab/plan'

const o = { agentId: 'b1', kind: 'codeview' as const, ref: 'diff:s1', title: 'Diff · Fix login' }
test('only known shapes become a tab', () => {
  assert.deepEqual(itemOfOpen(o), { kind: 'codeview', ref: 'diff:s1', botId: 'b1', title: 'Diff · Fix login' })
  assert.equal(itemOfOpen({ ...o, kind: 'web' as never, ref: 'https://x.test' }), null, 'websites go through the browser and its own rules')
  assert.equal(itemOfOpen({ ...o, kind: 'pane', ref: 'Context' }), null)
  assert.equal(itemOfOpen({ ...o, kind: 'file', ref: 'file:f1' }), null, 'a file tab needs its payload')
  assert.equal(itemOfOpen({ ...o, ref: '' }), null)
})
test('a tab comes to the front only for the Bot on screen, and never over typing in another tab', () => {
  assert.equal(inFront({ mine: true, chatView: true, typingInStage: false }), true)
  for (const x of [{ mine: false }, { chatView: false }, { typingInStage: true }]) assert.equal(inFront({ mine: true, chatView: true, typingInStage: false, ...x }), false)
})
