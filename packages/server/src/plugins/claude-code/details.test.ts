import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changeTotals, installedEditors, linesOf } from './details.js'

test('changes vs base: numstat rows are summed, a rename counts once, binary rows add nothing', () => {
  const z = ['3\t1\tsrc/a.ts', '-\t-\timg.png', '2\t2\t', 'old.ts', 'new.ts', ''].join('\0')
  assert.deepEqual(changeTotals(z), { add: 5, del: 3, files: 3 })
  assert.deepEqual(changeTotals(''), { add: 0, del: 0, files: 0 })
})

test('untracked text files add their lines; binary and empty ones add nothing', () => {
  assert.equal(linesOf(Buffer.from('a\nb\n')), 2)
  assert.equal(linesOf(Buffer.from('a\nb')), 2)
  assert.equal(linesOf(Buffer.from('')), 0)
  assert.equal(linesOf(Buffer.from([1, 0, 2])), 0)
  assert.deepEqual(changeTotals('1\t0\ta\0', [4, 0, 2]), { add: 7, del: 0, files: 3 })
})

test('editors: Finder and Terminal are always offered, the rest only when installed', () => {
  assert.deepEqual(installedEditors(() => false).map((e) => e.id), ['finder', 'terminal'])
  assert.deepEqual(installedEditors((p) => p === '/Applications/Cursor.app' || p === '/Applications/Zed.app').map((e) => e.id), ['cursor', 'zed', 'finder', 'terminal'])
})
