import assert from 'node:assert/strict'
import test from 'node:test'
import { firstLine, foldsPrompt } from '../renderer/src/plugins/claude-code/tab/botFold'

test('a Bot\u2019s prompt folds only when it is longer than about two lines', () => {
  assert.equal(foldsPrompt('Fix the parser'), false)
  assert.equal(foldsPrompt('One line\nand another'), false)
  assert.equal(foldsPrompt(`\n${'x'.repeat(180)}\n`), false, 'two full lines, blank ends not counted')
  assert.equal(foldsPrompt('x'.repeat(191)), true)
  assert.equal(foldsPrompt('a\n\nb'), true, 'a blank line between takes room too')
})

test('the folded line is the first one with words in it', () => {
  assert.equal(firstLine('\n  \n  Rename the flag  \nthen test'), 'Rename the flag')
  assert.equal(firstLine('x'.repeat(500)).length, 300)
  assert.equal(firstLine(' \n'), '')
})
