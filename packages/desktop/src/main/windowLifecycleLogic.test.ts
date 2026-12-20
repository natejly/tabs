import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reloadDelay, restorableBounds } from './windowLifecycleLogic'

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
