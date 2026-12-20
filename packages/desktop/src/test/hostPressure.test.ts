import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachinePressure } from '@boathouse/protocol'
import { hideUntil, issueKey, pruneHidden, visibleMachines } from '../renderer/src/lib/hostPressure'

const m = (id: string, ...kinds: ('memory' | 'disk')[]): MachinePressure => ({ machineId: id, label: id, local: id === 'local', issues: kinds.map((kind) => ({ kind, level: 'warn' as const, label: kind })), heaviest: [], memFreePct: 5, diskFreeGb: 50, cpuLoad: 0, at: 0 })

test('a hide covers only the troubles it was made for', () => {
  const now = 1000
  const hidden = { [issueKey(m('local', 'memory'))]: hideUntil('hour', now) }
  assert.equal(visibleMachines([m('local', 'memory')], hidden, now).length, 0)
  assert.equal(visibleMachines([m('local', 'memory', 'disk')], hidden, now).length, 1) // a new kind of trouble shows again
  assert.equal(visibleMachines([m('local', 'memory')], hidden, now + 3_600_001).length, 1)
  assert.equal(visibleMachines([m('local')], {}, now).length, 0) // no trouble, no notice
})
test('"until it clears" lasts until the trouble goes, then is forgotten', () => {
  const k = issueKey(m('a', 'disk'))
  assert.equal(hideUntil('clears'), Infinity)
  assert.deepEqual(pruneHidden([m('a', 'disk')], { [k]: Infinity }), { [k]: Infinity })
  assert.deepEqual(pruneHidden([m('a')], { [k]: Infinity }), {})
})
test('"until tomorrow" ends at the next midnight', () => {
  const d = new Date(hideUntil('tomorrow', new Date(2026, 11, 20, 15).getTime()))
  assert.deepEqual([d.getDate(), d.getHours()], [21, 0])
})
