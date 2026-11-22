import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rowState, rowWords } from '../renderer/src/lib/rowStatus'

test('precedence: error > needs you > running > unread > none', () => {
  const all = { error: true, needsYou: true, status: 'working', unread: true }
  assert.equal(rowState(all), 'error')
  assert.equal(rowState({ ...all, error: false }), 'needs')
  assert.equal(rowState({ ...all, error: false, needsYou: false }), 'running')
  assert.equal(rowState({ ...all, error: false, needsYou: false, status: 'idle' }), 'unread')
  assert.equal(rowState({ status: 'idle' }), 'none')
  assert.equal(rowState({}), 'none')
})

test('thinking runs, waiting alone does not (needs-you is derived by the caller)', () => {
  assert.equal(rowState({ status: 'thinking' }), 'running')
  assert.equal(rowState({ status: 'waiting' }), 'none')
})

test('words: rowing calls for running, shared by label and tooltip', () => {
  assert.equal(rowWords('running', 'working'), 'Drive')
  assert.equal(rowWords('running', 'thinking'), 'Coming forward')
  assert.equal(rowWords('error'), 'Hit an error')
  assert.equal(rowWords('needs'), 'Needs your OK')
  assert.equal(rowWords('unread'), 'Unread messages')
  assert.equal(rowWords('none'), undefined)
})
