import assert from 'node:assert/strict'
import { test } from 'node:test'

let tell: (on: boolean) => void = () => {}
Object.assign(globalThis, { window: { desktop: { onWindowShown: (cb: (on: boolean) => void) => { tell = cb; cb(true); return () => {} } } } })
const { pollWhileShown } = await import('../renderer/src/lib/windowShown')

test('a poll runs while the window is on screen, stops while it is hidden, and runs at once when it is back', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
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
})

test('a poll that starts in a hidden window waits for it to be shown', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  tell(false)
  let n = 0
  const stop = pollWhileShown(() => { n++ }, 2000)
  t.mock.timers.tick(10_000)
  assert.equal(n, 0)
  tell(true)
  assert.equal(n, 1)
  stop()
})
