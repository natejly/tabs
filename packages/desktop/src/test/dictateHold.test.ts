import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDictateHold } from '../renderer/src/lib/dictateHold'

function rig() {
  const log: string[] = []
  let fn: (() => void) | null = null
  const h = createDictateHold({
    start: () => log.push('start'), stop: () => log.push('stop'), cancel: () => log.push('cancel'),
    setTimer: ((f: () => void) => { fn = f; return 1 }) as never, clearTimer: (() => { fn = null }) as never,
  })
  return { h, log, fire: () => fn?.() }
}

test('tap shorter than the delay never records', () => {
  const r = rig(); r.h.down(); r.h.up(); r.fire(); assert.deepEqual(r.log, [])
})
test('hold past the delay records and release stops', () => {
  const r = rig(); r.h.down(); r.fire(); r.h.up(); assert.deepEqual(r.log, ['start', 'stop'])
})
test('another key cancels, before or after recording starts', () => {
  const a = rig(); a.h.down(); a.h.key(); a.fire(); a.h.up(); assert.deepEqual(a.log, [])
  const b = rig(); b.h.down(); b.fire(); b.h.key(); b.h.up(); assert.deepEqual(b.log, ['start', 'cancel'])
})
