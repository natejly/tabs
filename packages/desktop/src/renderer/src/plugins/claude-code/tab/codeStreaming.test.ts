import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeStreaming, shownPartial } from './streamBlocks'

test('a project\'s Response streaming wins; otherwise Chat\'s paragraph mode applies and Wait for full leaves the live text alone', () => {
  assert.equal(codeStreaming('full', 'paragraph'), 'full')
  assert.equal(codeStreaming('paragraph', 'full'), 'paragraph')
  assert.equal(codeStreaming(undefined, 'paragraph'), 'paragraph')
  assert.equal(codeStreaming(undefined, 'full'), 'live')
  assert.equal(codeStreaming(undefined, undefined), 'live')
})
test('the shown part of a streaming reply', () => {
  const t = 'First paragraph.\n\nSecond, still being wri'
  assert.equal(shownPartial(t, 'live'), t)
  assert.equal(shownPartial(t, 'full'), null)
  assert.equal(shownPartial(t, 'paragraph'), 'First paragraph.')
  assert.equal(shownPartial('Only a tail', 'paragraph'), null)
  assert.equal(shownPartial(null, 'paragraph'), null)
})
