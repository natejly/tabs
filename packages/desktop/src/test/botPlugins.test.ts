import assert from 'node:assert/strict'
import { test } from 'node:test'
import { botHas } from '../renderer/src/lib/botPlugins'

test('botHas: the stored list decides when the Bot has one', () => {
  assert.equal(botHas({ plugins: ['computer', 'web'] }, 'computer'), true)
  assert.equal(botHas({ plugins: ['web'] }, 'computer'), false)
  assert.equal(botHas({ plugins: ['web'] }, 'computer', true), false) // whenUnset is for an unset list only
  assert.equal(botHas({ plugins: [] }, 'computer', true), false)
})

test('botHas: an unset list is legacy and answers whenUnset', () => {
  assert.equal(botHas({}, 'claude-code'), false)
  assert.equal(botHas({}, 'computer', true), true)
  assert.equal(botHas({ plugins: undefined }, 'computer', false), false)
})

test('botHas: no Bot has nothing', () => {
  assert.equal(botHas(undefined, 'computer', true), false)
  assert.equal(botHas(null, 'computer'), false)
})
