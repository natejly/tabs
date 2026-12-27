import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onWindowShown, pollWhileShown, windowShown } from '../renderer/src/lib/windowShown'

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

test('a poll runs while the window can be seen, stops while it is hidden, and runs at once when it is back', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const g = globalThis as Record<string, unknown>
  const cbs = new Set<() => void>()
  let shown = true
  const tell = (on: boolean) => { shown = on; for (const cb of cbs) cb() }
  g.document = Object.assign(new EventTarget(), { hidden: false })
  g.window = { desktop: { windowShown: () => shown, onWindowShown: (cb: () => void) => { cbs.add(cb); return () => { cbs.delete(cb) } } } }
  try {
    let n = 0
    const stop = pollWhileShown(() => { n++ }, 2000)
    assert.equal(n, 1, 'at once')
    t.mock.timers.tick(4000)
    assert.equal(n, 3)
    tell(false)
    t.mock.timers.tick(3_600_000)
    assert.equal(n, 3, 'an hour hidden: not one request')
    tell(true)
    assert.equal(n, 4, 'back on screen')
    tell(true) // focus says it again
    assert.equal(n, 4)
    t.mock.timers.tick(2000)
    assert.equal(n, 5)
    stop()
    tell(false); tell(true); t.mock.timers.tick(4000)
    assert.equal(n, 5, 'stopped for good')

    tell(false)
    n = 0
    const stop2 = pollWhileShown(() => { n++ }, 2000) // started in a hidden window
    t.mock.timers.tick(10_000)
    assert.equal(n, 0)
    tell(true)
    assert.equal(n, 1)
    stop2()
  } finally { delete g.document; delete g.window }
})
