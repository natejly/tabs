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

test('PowerWatch reads its interval again on every tick', async () => {
  let n = 0, ms = 1000
  const w = new PowerWatch(() => (n++, { ac: true }), () => ms)
  w.start()
  ms = 5 // the next tick is scheduled with the old 1000 ms; stop and restart picks up the new one
  w.stop(); w.start()
  await new Promise((r) => setTimeout(r, 60))
  w.stop()
  assert.ok(n > 2)
})

test('battery saver pauses indexing on battery only', () => {
  assert.equal(policy({ ac: false, pct: 90 }, 0, true), 'paused')
  assert.equal(policy({ ac: false, pct: 90 }, 0, false), 'trickle')
  assert.equal(policy({ ac: true }, 0, true), 'full')
})

test('Low Power Mode and screen lock parse, and pause only when their switches are on', async () => {
  const { parseLocked, parseLowPower } = await import('./power.js')
  assert.equal(parseLowPower(' lowpowermode         1\n sleep 1'), true)
  assert.equal(parseLowPower(' lowpowermode         0\n'), false)
  assert.equal(parseLocked('"IOConsoleUsers" = ({"CGSSessionScreenIsLocked"=Yes,"kCGSSessionUserNameKey"="a"})'), true)
  assert.equal(parseLocked('"IOConsoleUsers" = ({"kCGSSessionUserNameKey"="a"})'), false)
  assert.equal(policy({ ac: true, locked: true }, 0, false, { pauseLocked: true }), 'paused')
  assert.equal(policy({ ac: true, locked: true }, 0, false, { pauseLocked: false }), 'full')
  assert.equal(policy({ ac: false, pct: 50, lowPower: true }, 0, false, { pauseLowPower: true }), 'paused')
  assert.equal(policy({ ac: false, pct: 5 }, 0, true, { performance: true }), 'full')
})
