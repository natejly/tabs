import test from 'node:test'
import assert from 'node:assert/strict'
import { gridCsv, gridHtml, gridMarkdown, gridText, parseAlert } from '../renderer/src/lib/mdActions'

const g = [['a', 'b|c'], ['1,2', '<x>']]
test('formats a table', () => {
  assert.equal(gridCsv(g), 'a,b|c\n"1,2",<x>')
  assert.equal(gridMarkdown(g), '| a | b\\|c |\n| --- | --- |\n| 1,2 | <x> |')
  assert.match(gridHtml(g), /<td>&lt;x&gt;<\/td>/)
  assert.equal(gridText(g).split('\n')[0], 'a    b|c')
})
test('parses alerts', () => {
  assert.deepEqual(parseAlert('[!WARNING]\nCareful'), { kind: 'warning', rest: 'Careful' })
  assert.equal(parseAlert('plain'), null)
})
