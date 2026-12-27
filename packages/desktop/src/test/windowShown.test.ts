import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onWindowShown, windowShown } from '../renderer/src/lib/windowShown'

test('a window counts as seen only when the page and the main process both say so; a client without the desktop bridge goes by the page', () => {
  const g = globalThis as Record<string, unknown>
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const bridge = { shown: true, cbs: new Set<() => void>() }
  g.document = doc
  g.window = { desktop: { windowShown: () => bridge.shown, onWindowShown: (cb: () => void) => { bridge.cbs.add(cb); return () => { bridge.cbs.delete(cb) } } } }
  try {
    assert.equal(windowShown(), true)
    bridge.shown = false // closed to the tray: the page still reads visible
    assert.equal(windowShown(), false)
    bridge.shown = true; doc.hidden = true
    assert.equal(windowShown(), false)
    let calls = 0
    const off = onWindowShown(() => { calls++ })
    doc.dispatchEvent(new Event('visibilitychange'))
    for (const cb of bridge.cbs) cb()
    assert.equal(calls, 2)
    off()
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(bridge.cbs.size, 0)
    assert.equal(calls, 2)
    g.window = {}
    doc.hidden = false
    assert.equal(windowShown(), true)
    onWindowShown(() => {})()
  } finally { delete g.document; delete g.window }
})
