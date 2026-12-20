import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeAwakeHold, wantAwake } from './keepAwakeLogic'

test('holds once while runs exist and releases when idle or disabled', () => {
  const log: string[] = []
  const hold = makeAwakeHold(() => (log.push('start'), 7), (id) => log.push(`stop${id}`))
  hold(wantAwake(true, 1)); hold(wantAwake(true, 2)); hold(wantAwake(true, 0)); hold(wantAwake(false, 3))
  assert.deepEqual(log, ['start', 'stop7'])
})
