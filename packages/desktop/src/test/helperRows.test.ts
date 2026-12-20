import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHelperRows } from '../renderer/src/plugins/claude-code/tab/helperRows'
import type { Item } from '../renderer/src/plugins/claude-code/tab/timeline'

const text = (seq: number, at: number): Item => ({ kind: 'row', seq, row: { kind: 'text', seq, text: `t${seq}`, at } })
const h = (id: string, createdAt: number) => ({ id, title: `Helper ${id}`, createdAt, relation: 'Helper' })

test('the parent shows "Created thread" for each helper, in time order, from the helper record alone', () => {
  const out = withHelperRows([text(1, 10), text(5, 50), text(9, 90)], [h('b', 70), h('a', 20), { id: 'x', title: 'Fork', createdAt: 1, relation: 'Side chat' }, { id: 'n', title: 'No time', relation: 'Helper' }])
  assert.deepEqual(out.map((i) => (i.kind === 'row' && i.row.kind === 'divider' ? `D:${i.row.open}` : i.seq)), [1, 'D:a', 5, 'D:b', 9])
  assert.equal(new Set(out.map((i) => i.seq)).size, out.length)
  const last = withHelperRows([text(1, 10)], [h('z', 999)])
  assert.equal(last.at(-1)?.kind === 'row' && last.at(-1)!.kind, 'row')
  assert.equal(withHelperRows([text(1, 10)], []).length, 1)
})
