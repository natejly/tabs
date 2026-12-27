import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actedPage, countPages, pageExpanded, pageShown, pageState, pageStateLabel } from '../renderer/src/lib/pageCard'
import { asksIn, onPage } from '../renderer/src/lib/browserStates'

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

test('pageStateLabel: the Bot name is a part of its own, so a long one is cut and the state after it is not', () => {
  assert.deepEqual(pageStateLabel('driving', 'Bot 12'), ['Bot 12', ' is driving'])
  assert.deepEqual((['yours', 'needs', 'done', 'idle'] as const).map((s) => pageStateLabel(s, 'Bot 12').join('')), ["You're driving", 'Needs you', 'Done', 'Idle'])
})

const amazon = { key: 'amazon', agentId: 'b', wc: 3 }, ebay = { key: 'ebay', agentId: 'b', wc: 4 }, other = { key: 'other', agentId: 'c', wc: 9 }

test('actedPage: the feed tab id is t<guest id>, and a page known to be that tab always wins', () => {
  assert.equal(actedPage([amazon, ebay, other], 'b', 't3', { ebay: { at: 5 } }), 'amazon')
  assert.equal(actedPage([amazon, ebay, other], 'b', 't4', {}), 'ebay')
  assert.equal(actedPage([amazon, ebay, other], 'b', 't9', {}), undefined) // another Bot's page
  assert.equal(actedPage([other], 'b', undefined, {}), undefined) // no page of its own
})

test('actedPage: with the feed tab unknown only the newest page counts, so a page from an earlier task never also says Driving', () => {
  assert.equal(actedPage([amazon, ebay, other], 'b', undefined, {}), 'ebay') // the last opened
  assert.equal(actedPage([amazon, ebay, other], 'b', undefined, { amazon: { at: 2 }, ebay: { at: 1 }, other: { at: 9 } }), 'amazon') // the last clicked or typed on
})

test('actedPage: a page whose guest id is not known yet is the acted one only when no other page is known to be', () => {
  const fresh = { key: 'fresh', agentId: 'b', wc: undefined }
  assert.equal(actedPage([amazon, fresh], 'b', 't3', { fresh: { at: 5 } }), 'amazon') // both said Driving before
  assert.equal(actedPage([amazon, fresh], 'b', 't7', {}), 'fresh') // the Bot is on a tab no known page has: it is the new one
  assert.equal(actedPage([amazon, fresh], 'b', 't7', { amazon: { at: 5 } }), 'fresh')
  assert.equal(actedPage([amazon, ebay], 'b', 't7', {}), undefined)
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

test('a run that stops to ask stays on its page until the list says for what; a wait in another chat is not about the page', () => {
  const [mine, other] = [{ botId: 'b1' }, { botId: 'b2' }]
  assert.equal(onPage('working', false, [], 'b1'), true)
  assert.equal(onPage('waiting', true, [], 'b1'), true) // the list has not loaded, or the answer just left it
  assert.equal(onPage('waiting', true, [other], 'b1'), true)
  assert.equal(onPage('waiting', true, [mine], 'b1'), false) // known: this chat's reads Needs you, another chat's leaves the page as it was
  assert.equal(onPage('waiting', false, [], 'b1'), false) // a routine's quiet run asked while the Bot was idle
  assert.equal(onPage('idle', true, [], 'b1'), false)
})

test('a Bot asks in its own chat, or as a member in a crew\u2019s; not in a routine or another Bot\u2019s chat', () => {
  assert.equal(asksIn([{ agentId: 'b1', botId: 'b1' }], 'b1', 'b1'), true)
  assert.equal(asksIn([{ agentId: 'crew', botId: 'b1' }], 'crew', 'b1'), true)
  assert.equal(asksIn([{ agentId: 'crew', botId: 'b2' }], 'crew', 'b1'), false) // another member
  assert.equal(asksIn([{ agentId: 'crew', botId: 'b1' }], 'b1', 'b1'), false) // seen from the Bot's own chat
  assert.equal(asksIn([{ agentId: 'rt:r1', botId: 'b1' }], 'b1', 'b1'), false)
})
