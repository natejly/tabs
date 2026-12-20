import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enterSends, finishedBlocks } from '../renderer/src/lib/composerPrefs'

test('send shortcut', () => {
  assert.equal(enterSends('enter', false, 'a\nb'), true)
  assert.equal(enterSends('modMultiline', false, 'one line'), true)
  assert.equal(enterSends('modMultiline', false, 'a\nb'), false)
  assert.equal(enterSends('modMultiline', true, 'a\nb'), true)
  assert.equal(enterSends('mod', false, 'x'), false)
})
test('finishedBlocks keeps whole paragraphs and closed fences only', () => {
  assert.equal(finishedBlocks('one'), '')
  assert.equal(finishedBlocks('one\n\ntwo'), 'one')
  assert.equal(finishedBlocks('a\n\n```\nx\n\ny\n```\n\nz'), 'a\n\n```\nx\n\ny\n```')
  assert.equal(finishedBlocks('a\n\n```\nx\n\ny'), 'a')
})
