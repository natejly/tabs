import assert from 'node:assert/strict'
import { test } from 'node:test'
import { delimited, TABLE_COLS, TABLE_ROWS } from '../renderer/src/plugins/claude-code/tab/delimited'

test('CSV quoting, CRLF, a byte order mark and TSV', () => {
  assert.deepEqual(delimited('\ufeffa,b\r\n"x, y","say ""hi""\nthere"\r\n,\n', ','), { rows: [['a', 'b'], ['x, y', 'say "hi"\nthere'], ['', '']], more: false })
  assert.deepEqual(delimited('a\t"b,c"', '\t').rows, [['a', '"b,c"']])
  assert.deepEqual(delimited('', ',').rows, [])
})

test('a huge table is cut, and says so', () => {
  const big = delimited('a\n'.repeat(TABLE_ROWS + 5), ',')
  assert.equal(big.rows.length, TABLE_ROWS)
  assert.equal(big.more, true)
  const wide = delimited(Array(TABLE_COLS + 3).fill('c').join(','), ',')
  assert.equal(wide.rows[0]!.length, TABLE_COLS)
  assert.equal(wide.more, true)
})
