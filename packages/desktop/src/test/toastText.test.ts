import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TITLE_MAX, toastParts } from '../renderer/src/lib/toastText'

test('short text is the whole toast', () => {
  assert.deepEqual(toastParts('  Saved report.pdf to Downloads ', 'info'), { title: 'Saved report.pdf to Downloads' })
  assert.deepEqual(toastParts('x'.repeat(TITLE_MAX), 'error'), { title: 'x'.repeat(TITLE_MAX) })
})

test('long text moves to the description under a word for its kind', () => {
  const long = 'x'.repeat(TITLE_MAX + 1)
  assert.deepEqual(toastParts(long, 'error'), { title: 'Failed', description: long })
  assert.deepEqual(toastParts(long, 'done'), { title: 'Done', description: long })
  assert.deepEqual(toastParts(long, 'info'), { title: 'Note', description: long })
})

test('a multi-line message cannot fit a one-line title', () => {
  assert.deepEqual(toastParts('a\nb', 'error'), { title: 'Failed', description: 'a\nb' })
})
