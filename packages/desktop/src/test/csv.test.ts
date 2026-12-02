import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCsv } from '../renderer/src/lib/csv'

test('parseCsv: quoted commas, escaped quotes, newlines in cells, CRLF, no trailing blank row', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","he said ""hi"""\n"two\nlines",3\n'), [['a', 'b'], ['x, y', 'he said "hi"'], ['two\nlines', '3']])
  assert.deepEqual(parseCsv('a\tb\n1\t2', '\t'), [['a', 'b'], ['1', '2']])
  assert.deepEqual(parseCsv(''), [])
  assert.deepEqual(parseCsv('a,,c\n'), [['a', '', 'c']])
})
