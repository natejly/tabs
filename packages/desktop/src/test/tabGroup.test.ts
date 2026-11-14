import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupedTabs } from '../renderer/src/lib/tabGroup'

const tabs = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
const ids = (p: string[]) => groupedTabs(tabs, p).order.map((t) => t.id).join('')

test('no split keeps the order', () => { assert.equal(ids([]), 'abcd'); assert.equal(groupedTabs(tabs, []).grouped.size, 0) })
test('non-adjacent split is contiguous at the first position, in pane order', () => { assert.equal(ids(['d', 'b']), 'adbc') })
test('bare main panes are ignored', () => { assert.equal(ids(['main:x', 'c']), 'abcd'); assert.equal(ids(['main:x', 'c', 'a']), 'cabd') })
test('a single tiled tab is not a group', () => { assert.equal(groupedTabs(tabs, ['b']).grouped.size, 0); assert.equal(ids(['b']), 'abcd') })
