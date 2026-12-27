import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countPages, newestPage, pageActed, pageExpanded, pageState } from '../renderer/src/lib/pageCard'

const base = { held: false, needs: false, working: false, done: false, acted: true }

test('pageState: Your turn beats Needs you beats Driving; Done only when nothing else holds', () => {
  assert.equal(pageState({ ...base, held: true, needs: true, working: true }), 'yours')
  assert.equal(pageState({ ...base, needs: true, working: true }), 'needs')
  assert.equal(pageState({ ...base, working: true }), 'driving')
  assert.equal(pageState({ ...base, done: true }), 'done')
  assert.equal(pageState(base), 'idle')
  assert.equal(pageState({ ...base, done: true, working: true }), 'driving') // a new run clears Done
})

test('pageState: control and approvals land on the page the Bot acted on; its other pages stay Done or Idle', () => {
  assert.equal(pageState({ ...base, acted: false, held: true }), 'idle')
  assert.equal(pageState({ ...base, acted: false, needs: true, working: true }), 'idle')
  assert.equal(pageState({ ...base, acted: false, working: true, done: true }), 'idle')
  assert.equal(pageState({ ...base, acted: false, done: true }), 'done')
  assert.equal(pageState({ ...base, done: true, held: true }), 'yours')
  assert.equal(pageState({ ...base, done: true, needs: true }), 'needs')
})

test('pageExpanded: live states show the thumbnail, Done and Idle fold to a line', () => {
  assert.deepEqual((['driving', 'yours', 'needs', 'done', 'idle'] as const).map(pageExpanded), [true, true, true, false, false])
})

test('pageActed: the feed tab id is t<guest id>; unknown on either side counts as acted', () => {
  assert.equal(pageActed({ key: 'k', wc: 7 }, 't7'), true)
  assert.equal(pageActed({ key: 'k', wc: 7 }, 't8'), false)
  assert.equal(pageActed({ key: 'k', wc: undefined }, 't8'), true)
  assert.equal(pageActed({ key: 'k', wc: 7 }, undefined), true)
})

test('countPages: the top rail badge counts only this Bot', () => {
  assert.equal(countPages([{ agentId: 'a' }, { agentId: 'b' }, { agentId: 'a' }], 'a'), 2)
  assert.equal(countPages([], 'a'), 0)
})

test('pageActed: with the feed tab unknown, only the Bot\'s newest page counts, so an old page from an earlier task never also says Driving', () => {
  const entries = [{ key: 'amazon', agentId: 'b' }, { key: 'ebay', agentId: 'b' }, { key: 'other', agentId: 'c' }]
  assert.equal(newestPage(entries, 'b', {}), 'ebay') // no acts yet: the newest page opened
  assert.equal(newestPage(entries, 'b', { amazon: { at: 2 }, ebay: { at: 1 } }), 'amazon') // the page last clicked or typed on
  assert.equal(newestPage(entries, 'x', {}), undefined)
  const newest = newestPage(entries, 'b', { ebay: { at: 5 } })
  assert.equal(pageActed({ key: 'amazon', wc: 3 }, undefined, newest), false)
  assert.equal(pageActed({ key: 'ebay', wc: 4 }, undefined, newest), true)
  assert.equal(pageActed({ key: 'amazon', wc: undefined }, 't4', newest), false)
  assert.equal(pageActed({ key: 'amazon', wc: 3 }, 't3', newest), true) // a known feed tab always wins
})

test('pageState: a waiting handoff reads Needs you (or You\'re driving once taken) on its own page, whatever the Bot last did', () => {
  assert.equal(pageState({ ...base, asked: true, working: true }), 'needs')
  assert.equal(pageState({ ...base, asked: true, acted: false }), 'needs')
  assert.equal(pageState({ ...base, asked: true, held: true, acted: false }), 'yours')
})
