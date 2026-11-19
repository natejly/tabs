import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachProblem, isImageFile, withAttachments, MAX_ATTACH_BYTES } from '../renderer/src/plugins/coding/attach'

test('withAttachments appends one line per file after the text', () => {
  const a = { path: '/d/a.png', name: 'a.png', image: true }, b = { path: '/d/b.txt', name: 'b.txt', image: false }
  assert.equal(withAttachments('  fix this ', [a, b]), 'fix this\n[Image attached: /d/a.png]\n[File attached: /d/b.txt]')
  assert.equal(withAttachments('', [a]), '[Image attached: /d/a.png]')
  assert.equal(withAttachments('hi', []), 'hi')
})

test('attachProblem gates empty and oversized files; isImageFile reads type or extension', () => {
  assert.equal(attachProblem({ name: 'a', size: 10 }), null)
  assert.match(attachProblem({ name: 'a', size: 0 })!, /empty/)
  assert.match(attachProblem({ name: 'big', size: MAX_ATTACH_BYTES + 1 })!, /20 MB/)
  assert.equal(isImageFile({ type: 'image/png', name: 'x' }), true)
  assert.equal(isImageFile({ type: '', name: 'x.JPG' }), true)
  assert.equal(isImageFile({ type: 'text/plain', name: 'x.txt' }), false)
})
