import assert from 'node:assert/strict'
import { test } from 'node:test'
import { childTree, heaviest, issuesOf, parsePs, subtree, total } from './host.js'
import { leased, lookedAt, pausedFor, resetLeases, touchLease } from './background.js'
import { cleanLoad } from '../../machineload.js'

const ps = parsePs(`  1     0  0.0  1000 /sbin/launchd
 10     1  1.0  2048 /app/server
 11    10 50.5 204800 claude --resume SECRET=abc
 12    11  5.0 102400 node tool
 13    10  0.1   512 sleep 5
 99     1  9.0 999999 other`)

test('parsePs reads one process a line', () => {
  assert.equal(ps.length, 6)
  assert.deepEqual(ps[2], { pid: 11, ppid: 10, cpu: 50.5, rssKb: 204800, command: 'claude --resume SECRET=abc' })
})
test('subtree and total follow the children', () => {
  assert.deepEqual(subtree(ps, 11).map((p) => p.pid), [11, 12])
  assert.deepEqual(total(subtree(ps, 11)), { rssMb: 300, cpu: 55.5 })
})
test('heaviest ranks sessions by memory and skips ones without a process', () => {
  const h = heaviest(ps, [{ id: 'a', title: 'A', pid: 13 }, { id: 'b', title: 'B', pid: 11 }, { id: 'c', title: 'C' }])
  assert.deepEqual(h.map((x) => x.sessionId), ['b', 'a'])
})
test('childTree lists descendants of the root only, depth first', () => {
  const t = childTree(ps, 10)
  assert.deepEqual(t.map((r) => [r.pid, r.depth]), [[11, 0], [12, 1], [13, 0]])
})
test('issuesOf names each trouble and puts critical first', () => {
  assert.deepEqual(issuesOf({ memFreePct: 50, diskFreeGb: 500, cpuLoad: 0.2 }), [])
  const i = issuesOf({ memFreePct: 10, diskFreeGb: 500, cpuLoad: 4, ioPct: 30 })
  assert.deepEqual(i.map((x) => [x.kind, x.level]), [['cpu', 'critical'], ['memory', 'warn'], ['io', 'warn']])
  assert.equal(issuesOf({ memFreePct: 50, diskFreeGb: 0.1, cpuLoad: 0 })[0]?.label, 'Almost out of disk space')
})
test('pausedFor: lock, Low Power Mode, then Battery saver on battery', () => {
  const s = { powerProfile: 'balanced', pauseWhenLocked: true, pauseWhenLowPower: true }
  assert.equal(pausedFor(s, { ac: true }), undefined)
  assert.match(pausedFor(s, { ac: true, locked: true })!, /locked/)
  assert.match(pausedFor(s, { ac: true, lowPower: true })!, /Low Power/)
  assert.equal(pausedFor(s, { ac: false }), undefined)
  assert.match(pausedFor({ ...s, powerProfile: 'battery' }, { ac: false })!, /Battery saver/)
  assert.equal(pausedFor({ ...s, pauseWhenLocked: false }, { ac: true, locked: true }), undefined)
})
test('leases expire and only gate Battery saver once any client has reported', () => {
  resetLeases()
  const ctx = (p: string) => ({ settings: { get: () => ({ powerProfile: p }) } }) as never
  assert.equal(lookedAt(ctx('battery'), 'a', 0), true) // nobody ever reported: not starved
  touchLease('b', 1000, 45_000)
  assert.equal(lookedAt(ctx('battery'), 'a', 2000), false)
  assert.equal(lookedAt(ctx('battery'), 'b', 2000), true)
  assert.equal(lookedAt(ctx('balanced'), 'a', 2000), true)
  assert.equal(leased('b', 1000 + 45_001), false)
  resetLeases()
})
test('cleanLoad clamps a daemon report and rejects junk', () => {
  assert.equal(cleanLoad('x'), undefined)
  const l = cleanLoad({ memFreePct: 500, diskFreeGb: -3, cpuLoad: 'a', cores: 0, agents: [{ pid: 1, rssMb: 5, cpu: 1 }, { pid: 77, rssMb: 5, cpu: 1 }] })!
  assert.deepEqual([l.memFreePct, l.diskFreeGb, l.cpuLoad, l.cores, l.agents?.length], [100, 0, 0, 1, 1])
})
