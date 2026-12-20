import assert from 'node:assert/strict'
import test from 'node:test'
import { entryAt, toNative } from '../shared/nativeMenu'

test('native menu data: groups and checks carry over, a node entry keeps the menu in the page, paths find the entry', () => {
  const hit = () => undefined
  const items = [{ label: 'Open', onSelect: hit }, 'sep', { label: 'More', sub: [{ label: 'A', checked: true, onSelect: hit }, { label: 'B', disabled: true, onSelect: hit }] }]
  assert.deepEqual(toNative(items), [{ label: 'Open' }, { sep: true }, { label: 'More', sub: [{ label: 'A', checked: true }, { label: 'B', disabled: true }] }])
  assert.equal(toNative([{ label: 'x', node: 1 }]), null)
  assert.equal(entryAt<{ label: string }>(items, [2, 0])?.label, 'A')
  assert.equal(entryAt(items, [9]), undefined)
})
