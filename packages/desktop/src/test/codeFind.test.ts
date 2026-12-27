import assert from 'node:assert/strict'
import test from 'node:test'
import { findRows, holder } from '../renderer/src/plugins/claude-code/tab/findRows'

test('findRows matches owner, reply and plan text case-insensitively over the whole history; holder finds a row inside a fold', () => {
  const rows = [{ kind: 'owner', seq: 1, text: 'Fix the Parser', queued: false }, { kind: 'text', seq: 2, text: 'done' }, { kind: 'plan', seq: 3, text: 'parser plan', status: 'shown' }, { kind: 'task', seq: 4, text: 'x', detail: 'PARSER log' }] as never
  assert.deepEqual(findRows(rows, 'parser'), [1, 3, 4])
  assert.deepEqual(findRows(rows, ' '), [])
  const items = [{ kind: 'row', seq: 1 }, { kind: 'fold', seq: 5, label: 'w', items: [{ kind: 'row', seq: 2 }] }] as never
  assert.equal(holder(items, 2), 1)
  assert.equal(holder(items, 9), -1)
})

test('find matches a rendered page by its title, caption and visible words', () => {
  const rows = [{ kind: 'media', seq: 7, caption: 'Weekly', items: [{ id: 'a', name: 'Sales.html', kind: 'text', mime: 'text/plain', size: 1, page: true, text: 'Total 42' }] }] as never
  for (const q of ['sales', 'weekly', 'total 42']) assert.deepEqual(findRows(rows, q), [7])
  assert.deepEqual(findRows(rows, 'nothing'), [])
})
