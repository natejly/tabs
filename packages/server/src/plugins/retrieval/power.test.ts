import assert from 'node:assert/strict'
import test from 'node:test'
import { PowerWatch, parsePower, policy } from './power.js'

test('parses pmset output', () => {
  assert.deepEqual(parsePower("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true"), { ac: true, pct: 100 })
  assert.deepEqual(parsePower("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t73%; discharging; 4:10 remaining present: true"), { ac: false, pct: 73 })
  assert.deepEqual(parsePower("Now drawing from 'AC Power'\n"), { ac: true })
})
test('policy table', () => {
  assert.equal(policy({ ac: true, pct: 5 }, 10), 'full')
  assert.equal(policy({ ac: false, pct: 19 }, 10), 'paused')
  assert.equal(policy({ ac: false, pct: 20 }, 10), 'trickle')
  assert.equal(policy({ ac: false }, 10), 'trickle')
})
test('PowerWatch polls only after start() and stops cleanly', async () => {
  let n = 0, ac = true
  const read = () => (n++, { ac })
  const w = new PowerWatch(read, 5)
  const seen: boolean[] = []
  w.onChange((p) => seen.push(p.ac))
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(n, 1) // constructor read only, no timer
  w.start(); w.start()
  ac = false
  await new Promise((r) => setTimeout(r, 40))
  assert.ok(n > 2)
  assert.deepEqual(seen, [false])
  w.stop()
  const after = n
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(n, after)
  new PowerWatch(read, 5).stop() // never started
})

test('battery saver pauses indexing on battery only', () => {
  assert.equal(policy({ ac: false, pct: 90 }, 0, true), 'paused')
  assert.equal(policy({ ac: false, pct: 90 }, 0, false), 'trickle')
  assert.equal(policy({ ac: true }, 0, true), 'full')
})
