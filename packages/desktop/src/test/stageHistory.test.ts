import assert from 'node:assert/strict'
import test from 'node:test'
import { resetStageHistory, step, visit } from '../renderer/src/lib/stageHistory'

test('stage history: back and forward skip closed tabs and a step does not record itself', () => {
  resetStageHistory()
  const all = () => true
  visit('a'); visit('b'); visit('c')
  assert.equal(step(-1, all), 'b')
  visit('b') // the focus the step caused
  assert.equal(step(-1, (id) => id !== 'b'), 'a') // b closed
  assert.equal(step(1, all), 'b')
  visit('d') // a new tab drops what was ahead
  assert.equal(step(1, all), undefined)
  assert.equal(step(-1, all), 'b')
})
