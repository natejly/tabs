import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hotStable } from '../renderer/src/lib/hotStable'

test('hotStable: the value made on the first run of a module survives its hot re-runs', () => {
  const hot = { data: {} as Record<string, unknown> }
  const first = hotStable(hot, 'ctx', () => ({ id: 1 }))
  const rerun = hotStable(hot, 'ctx', () => ({ id: 2 })) // the module body ran again
  assert.equal(rerun, first)
  assert.equal(hotStable(hot, 'other', () => 'x'), 'x')
})

test('hotStable: without HMR it just makes the value', () => {
  assert.deepEqual(hotStable(undefined, 'ctx', () => ({ id: 3 })), { id: 3 })
})
