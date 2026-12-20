import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crashPlan } from '../renderer/src/lib/tabLive'

test('crashPlan backs off, gives up after 3 in 30 s, forgives old crashes', () => {
  let r: number[] = []
  const d: [boolean, number][] = []
  for (const t of [0, 1000, 2000, 3000]) { const p = crashPlan(r, t); r = p.recent; d.push([p.reload, p.delay]) }
  assert.deepEqual(d, [[true, 500], [true, 1000], [true, 2000], [false, 4000]])
  assert.equal(crashPlan(r, 40_000).reload, true)
})
