import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countPages, pageActed, pageExpanded, pageShown, pageState } from '../renderer/src/lib/pageCard'

const base = { held: false, needs: false, working: false, done: false, acted: true }

test('pageState: Your turn beats Needs you beats Driving; Done only when nothing else holds', () => {
  assert.equal(pageState({ ...base, held: true, needs: true, working: true }), 'yours')
  assert.equal(pageState({ ...base, needs: true, working: true }), 'needs')
  assert.equal(pageState({ ...base, working: true }), 'driving')
  assert.equal(pageState({ ...base, done: true }), 'done')
  assert.equal(pageState(base), 'idle')
  assert.equal(pageState({ ...base, done: true, working: true }), 'driving') // a new run clears Done
})

test('pageState: approvals land on the page the Bot acted on; its other pages stay Done or Idle. A held page is Your turn wherever the Bot last acted', () => {
  assert.equal(pageState({ ...base, acted: false, held: true }), 'yours')
  assert.equal(pageState({ ...base, acted: false, needs: true, working: true }), 'idle')
  assert.equal(pageState({ ...base, acted: false, working: true, done: true }), 'idle')
  assert.equal(pageState({ ...base, acted: false, done: true }), 'done')
  assert.equal(pageState({ ...base, done: true, held: true }), 'yours')
  assert.equal(pageState({ ...base, done: true, needs: true }), 'needs')
})

test('pageExpanded: live states show the thumbnail, Done folds to a line', () => {
  assert.deepEqual((['driving', 'yours', 'needs', 'done', 'idle'] as const).map(pageExpanded), [true, true, true, false, false])
})

test('pageShown: an Idle page has no card; every other state keeps one', () => {
  assert.deepEqual((['driving', 'yours', 'needs', 'done', 'idle'] as const).map(pageShown), [true, true, true, true, false])
})

test('pageActed: the feed tab id is t<guest id>; unknown on either side counts as acted', () => {
  assert.equal(pageActed({ wc: 7 }, 't7'), true)
  assert.equal(pageActed({ wc: 7 }, 't8'), false)
  assert.equal(pageActed({ wc: undefined }, 't8'), true)
  assert.equal(pageActed({ wc: 7 }, undefined), true)
})

test('countPages: the top rail badge counts only this Bot', () => {
  assert.equal(countPages([{ agentId: 'a' }, { agentId: 'b' }, { agentId: 'a' }], 'a'), 2)
  assert.equal(countPages([], 'a'), 0)
})

test('pageState: a waiting handoff reads Needs you (or You\'re driving once taken) on its own page, whatever the Bot last did', () => {
  assert.equal(pageState({ ...base, asked: true, working: true }), 'needs')
  assert.equal(pageState({ ...base, asked: true, acted: false }), 'needs')
  assert.equal(pageState({ ...base, asked: true, held: true, acted: false }), 'yours')
})
