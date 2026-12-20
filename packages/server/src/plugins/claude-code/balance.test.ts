import '../../testutil.js' // loads the plugin in its usual order (a direct import of this module meets a cycle)
import assert from 'node:assert/strict'
import test from 'node:test'
import { BAL, pickFreest, type Cand } from './balance.js'

const now = 1_000_000
const c = (id: string, cpu: number, mem: number, o: Partial<Cand> = {}): Cand => ({ id, weight: 'normal', load: { cpu, memFreePct: mem }, at: now, ...o })

test('picks the most free cpu and memory', () => {
  assert.equal(pickFreest([c('a', 0.5, 50), c('b', 0.1, 60)], now), 'b')
})
test('weights: prefer doubles, less halves, manual never', () => {
  assert.equal(pickFreest([c('a', 0.2, 50, { weight: 'prefer' }), c('b', 0.1, 60)], now), 'a')
  assert.equal(pickFreest([c('a', 0.1, 60, { weight: 'less' }), c('b', 0.1, 60)], now), 'b')
  assert.equal(pickFreest([c('a', 0.0, 90, { weight: 'manual' })], now), undefined)
})
test('overloaded and stale computers are skipped', () => {
  assert.equal(pickFreest([c('a', BAL.cpuMax, 80), c('b', 0.9, BAL.memMinPct), c('c', 0.1, 50, { at: now - BAL.staleMs - 1 }), { id: 'd', weight: 'normal' }], now), undefined)
})
