import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeQuitGate, reloadDelay, restorableBounds, splashText, startupFailureDetail } from './windowLifecycleLogic'

const screen = { x: 0, y: 0, width: 1920, height: 1080 }
test('restore keeps visible bounds, drops off-screen or tiny ones', () => {
  assert.deepEqual(restorableBounds({ x: 10, y: 20, width: 1000, height: 700, maximized: true }, [screen]), { x: 10, y: 20, width: 1000, height: 700, maximized: true })
  assert.equal(restorableBounds({ x: 5000, y: 0, width: 1000, height: 700 }, [screen]), null) // the second display was unplugged
  assert.equal(restorableBounds({ x: 0, y: 0, width: 300, height: 700 }, [screen]), null)
  assert.equal(restorableBounds({}, [screen]), null)
})
test('reload backs off then gives up', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(reloadDelay), [1000, 2000, 4000, 8000, 16000, null])
})
test('hold-to-quit: single press shows the hint, double press or a held key quits', () => {
  const press = (times: number[]) => { const g = makeQuitGate(); return times.map((t) => g(t + 1000)) }
  assert.deepEqual(press([0]), ['show'])
  assert.deepEqual(press([0, 250]), ['show', 'quit'])
  assert.deepEqual(press([0, 600]), ['show', 'show']) // too slow for a double tap
  assert.deepEqual(press([0, 375, 465, 555, 645, 735, 825, 915, 1005]).pop(), 'quit') // key repeat for a second
  assert.deepEqual(press([0, 2000]), ['show', 'show']) // the hint has gone: start over
})
test('quit shortcut "double": a held key never quits, two quick presses do', () => {
  const press = (times: number[]) => { const g = makeQuitGate(() => 'double'); return times.map((t) => g(t + 1000)) }
  assert.equal(press([0, 375, 465, 555, 645, 735, 825, 915, 1005]).includes('quit'), false)
  assert.deepEqual(press([0, 250]), ['show', 'quit'])
})
test('splash and failure text', () => {
  assert.equal(splashText(null), 'Starting Tabs…')
  assert.equal(splashText({ step: 2, of: 4 }), 'Finishing update · step 2 of 4')
  assert.equal(startupFailureDetail('boom', ''), 'boom')
  assert.ok(startupFailureDetail('boom', 'a\nb\nc').endsWith('c'))
})
