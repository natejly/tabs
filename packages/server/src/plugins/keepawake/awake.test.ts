import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BusySet } from './awake.js'

test('busy while a Bot runs or a coding session works; not for shells, waiting, idle', () => {
  const b = new BusySet()
  b.agent({ id: 'x', status: 'working' } as never)
  b.task({ id: '1', kind: 'cli', status: 'running' })
  b.task({ id: '2', kind: 'shell', status: 'running' })
  b.task({ id: '3', kind: 'cli', status: 'running', waitingAt: 5 })
  assert.equal(b.size, 2)
  b.agent({ id: 'x', status: 'idle' } as never)
  b.task({ id: '1', kind: 'cli', status: 'done' })
  assert.equal(b.size, 0)
})
