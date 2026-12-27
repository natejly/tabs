import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TITLE_MAX, toastParts } from '../renderer/src/lib/toastText'

test('short text is the whole toast', () => {
  assert.deepEqual(toastParts('  Saved report.pdf to Downloads ', 'info'), { title: 'Saved report.pdf to Downloads' })
  assert.deepEqual(toastParts('x'.repeat(TITLE_MAX), 'error'), { title: 'x'.repeat(TITLE_MAX) })
})

test('long text keeps its subject in the title, never a bare "Failed" or "Note"', () => {
  assert.deepEqual(toastParts('Bot 01 needs you: Write a/very/long/path/to/report.txt', 'info'), { title: 'Bot 01 needs you', description: 'Write a/very/long/path/to/report.txt' })
  const long = 'x'.repeat(TITLE_MAX + 1)
  const p = toastParts(long, 'error')
  assert.equal(p.title, 'x'.repeat(TITLE_MAX - 1) + '…')
  assert.equal(p.description, long)
})

test('a multi-line message cannot fit a one-line title', () => {
  assert.deepEqual(toastParts('a\nb', 'error'), { title: 'a', description: 'b' })
})

test('nothing is said twice: a short first sentence is the title and only the rest goes under it', () => {
  assert.deepEqual(toastParts('Draft stashed. Ctrl+S in an empty box brings it back.', 'info'), { title: 'Draft stashed', description: 'Ctrl+S in an empty box brings it back.' })
  assert.deepEqual(toastParts('Delete the file? It has unsaved changes in it.', 'info'), { title: 'Delete the file?', description: 'It has unsaved changes in it.' })
  assert.deepEqual(toastParts('Draft stashed. One thing to know: it is kept for a day.', 'info'), { title: 'Draft stashed', description: 'One thing to know: it is kept for a day.' })
  assert.equal(toastParts('Pick a folder, e.g. one with a long name in it.', 'info').description, 'Pick a folder, e.g. one with a long name in it.') // an abbreviation does not end a sentence
})
