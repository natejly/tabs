import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeAwakeHold, trackBusyTask, wantAwake } from './keepAwakeLogic'

test('holds once while runs exist and releases when idle or disabled', () => {
  const log: string[] = []
  const hold = makeAwakeHold(() => (log.push('start'), 7), (id) => log.push(`stop${id}`))
  hold(wantAwake(true, 1)); hold(wantAwake(true, 2)); hold(wantAwake(true, 0)); hold(wantAwake(false, 3))
  assert.deepEqual(log, ['start', 'stop7'])
})

test('coding session turns hold the Mac awake; idle, waiting, stalled, being stopped and shells do not', () => {
  const busy = new Set<string>()
  const t = (id: string, o: object = {}) => ({ id, kind: 'cli' as const, status: 'running' as const, ...o })
  trackBusyTask(busy, t('a')); trackBusyTask(busy, t('s', { kind: 'shell' })); trackBusyTask(busy, t('w', { waitingAt: 1 }))
  assert.deepEqual([...busy], ['a'])
  assert.equal(wantAwake(true, 0, busy.size), true)
  for (const over of [{ idleAt: 1 }, { stoppingAt: 1, stopFailedAt: 2 }]) {
    trackBusyTask(busy, t('a'))
    trackBusyTask(busy, t('a', over))
    assert.equal(wantAwake(true, 0, busy.size), false)
  }
})
