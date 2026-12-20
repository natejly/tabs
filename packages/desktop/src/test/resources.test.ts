import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkText, groupByCategory, rateText, type ProcCat } from '../renderer/src/lib/resources'

const p = (pid: number, category: ProcCat['category'], rssMb: number, cpu = 1): ProcCat => ({ pid, ppid: 1, depth: 0, category, side: 'server', cpu, rssMb, command: 'x' })

test('groupByCategory sums each group and puts the biggest first', () => {
  const g = groupByCategory([p(1, 'terminal', 10), p(2, 'provider', 300, 5), p(3, 'provider', 100, 2.5)])
  assert.deepEqual(g.map((x) => [x.category, x.rssMb, x.cpu]), [['provider', 400, 7.5], ['terminal', 10, 1]])
})
test('rates and check results read plainly', () => {
  assert.equal(rateText(2048, 'bytes'), '2 KB/s')
  assert.equal(rateText(7, 'ops'), '7/s')
  assert.equal(checkText({ state: 'reachable', status: 200, ms: 12 }), 'Reachable (200, 12 ms)')
  assert.equal(checkText({ state: 'timeout', ms: 3000 }), 'Timed out')
})
