import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePower, policy } from './power.js'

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
