import assert from 'node:assert/strict'
import test from 'node:test'
import { taskRows } from './taskManagerLogic'

test('task rows: pages by title, biggest first, only a page can be ended', () => {
  const m = (pid: number, kb: number, type = 'Tab') => ({ pid, type, memory: { workingSetSize: kb }, cpu: { percentCPUUsage: 1.234 } })
  const rows = taskRows([m(1, 2048, 'GPU'), m(2, 8192), m(3, 4096)], [{ pid: 2, title: 'Docs', url: 'https://a.test/', kind: 'page' }, { pid: 3, title: '', url: 'https://b.test/', kind: 'app' }])
  assert.deepEqual(rows.map((r) => [r.pid, r.name, r.memoryMB, r.canEnd]), [[2, 'Docs', 8, true], [3, 'https://b.test/', 4, false], [1, 'GPU', 2, false]])
  assert.equal(rows[0]!.cpu, 1.2)
})
