import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scopeOwnerTabs } from '../main/ownerScope'

test('a Bot is told only about the owner tabs in its own set; unreported tabs are in nobody\'s', () => {
  const owner = new Map([[11, 'a'], [12, 'b'], [13, 'a']])
  const res = { tabs: [{ id: 'o11', title: 'x' }, { id: 'o12', title: 'y' }, { id: 'o13', title: 'z' }, { id: 'o99', title: 'w' }] }
  assert.deepEqual((scopeOwnerTabs(res, 'a', owner) as typeof res).tabs.map((t) => t.id), ['o11', 'o13'])
  assert.deepEqual((scopeOwnerTabs(res, 'b', owner) as typeof res).tabs.map((t) => t.id), ['o12'])
  assert.deepEqual((scopeOwnerTabs(res, 'c', owner) as typeof res).tabs, [])
  assert.equal(scopeOwnerTabs(null, 'a', owner), null)
})
