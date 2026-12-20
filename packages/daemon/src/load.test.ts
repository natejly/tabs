import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hostLoad } from './load.js'

test('hostLoad reports this computer and the memory of a given pid tree', async () => {
  const l = await hostLoad(() => [process.pid], Date.now() + 1e9)
  assert.ok(l)
  assert.ok(l.memFreePct >= 0 && l.memFreePct <= 100 && l.cores >= 1)
  assert.equal(l.agents?.[0]?.pid, process.pid)
  assert.ok((l.agents?.[0]?.rssMb ?? 0) > 0)
})
