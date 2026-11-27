import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDictateHold, dictateShortcut } from '../renderer/src/lib/dictateHold'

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

const k = (o: Partial<Parameters<typeof dictateShortcut>[0]> = {}) => ({ key: 'd', code: 'KeyD', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })
test('dictateShortcut: toggle and cancel', () => {
  assert.equal(dictateShortcut(k({ metaKey: true }), true, false), 'toggle')
  assert.equal(dictateShortcut(k({ metaKey: true }), true, true), 'toggle')
  assert.equal(dictateShortcut(k({ ctrlKey: true }), true, false), null)
  assert.equal(dictateShortcut(k({ ctrlKey: true }), false, false), 'toggle')
  assert.equal(dictateShortcut(k({ metaKey: true, shiftKey: true }), true, false), null)
  assert.equal(dictateShortcut(k({ metaKey: true, repeat: true }), true, false), null)
  assert.equal(dictateShortcut(k({ metaKey: true, code: 'KeyH' }), true, false), 'toggle') // Dvorak: the D letter sits on another physical key
  assert.equal(dictateShortcut(k({ metaKey: true, key: 'x' }), true, false), null)
  assert.equal(dictateShortcut(k({ key: 'Escape', code: 'Escape' }), true, true), 'cancel')
  assert.equal(dictateShortcut(k({ key: 'Escape', code: 'Escape' }), true, false), null)
})

test('settings copy names the composer dictation keys', async () => {
  const { dictateLabel } = await import('../renderer/src/lib/dictateHold')
  assert.equal(dictateLabel(true), '⌘D in the composer · Esc cancels')
  assert.equal(dictateLabel(false), 'Ctrl+D in the composer · Esc cancels')
})
