import test from 'node:test'
import assert from 'node:assert/strict'
import { heightForLines, linesThatFit, MAX_ROW_PX, wrapLineCount } from '../renderer/src/plugins/office/sheetFit'

const m = (s: string) => s.length * 10 // monospace: 10px a character

test('short text is one line; hard newlines add lines; empty paragraphs count', () => {
  assert.equal(wrapLineCount('hello', 100, m), 1)
  assert.equal(wrapLineCount('a\nb\n\nc', 100, m), 4)
  assert.equal(wrapLineCount('', 100, m), 1)
})

test('words wrap at spaces', () => {
  assert.equal(wrapLineCount('aaaa bbbb cccc', 90, m), 2) // 'aaaa bbbb' is 90
  assert.equal(wrapLineCount('aaaa bbbb cccc', 85, m), 3)
})

test('a word wider than the cell breaks across lines', () => {
  assert.equal(wrapLineCount('abcdefghij', 40, m), 3)
  assert.equal(wrapLineCount('xx abcdefghij', 40, m), 4)
})

test('degenerate widths do not loop', () => { assert.equal(wrapLineCount('abc def', 0, m), 1) })

test('row heights follow lines, capped; line clamp keeps whole lines', () => {
  assert.equal(heightForLines(1, 15), 22)
  assert.ok(heightForLines(3, 15) > heightForLines(2, 15))
  assert.equal(heightForLines(1000, 15), MAX_ROW_PX)
  assert.equal(linesThatFit(48, 14.67), 2)
  assert.equal(linesThatFit(10, 20), 1)
})
