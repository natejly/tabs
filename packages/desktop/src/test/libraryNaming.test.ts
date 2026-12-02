import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nameProblem, stemLength, uniqueName } from '../renderer/src/lib/libraryNaming'

test('names: empty, slashes and dots are refused', () => {
  assert.ok(nameProblem('  '))
  assert.ok(nameProblem('a/b'))
  assert.ok(nameProblem('a\\b'))
  assert.ok(nameProblem('.hidden'))
  assert.equal(nameProblem('Plan 2.md'), null)
})
test('a taken name gets (2), (3), keeping the extension', () => {
  assert.equal(uniqueName('Untitled note.md', ['other.md']), 'Untitled note.md')
  assert.equal(uniqueName('Untitled note.md', ['untitled note.md']), 'Untitled note (2).md')
  assert.equal(uniqueName('Untitled note.md', ['Untitled note.md', 'Untitled note (2).md']), 'Untitled note (3).md')
  assert.equal(uniqueName('New folder', ['New folder']), 'New folder (2)')
})
test('selection stops before the extension', () => {
  assert.equal(stemLength('Untitled note.md'), 13)
  assert.equal(stemLength('New folder'), 10)
  assert.equal(stemLength('.md'), 3)
})
