import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newestAsk, suffixOf } from '../renderer/src/lib/addrSuggest'

test('suffixOf: only a real extension of what was typed, case kept as typed', () => {
  assert.equal(suffixOf('gith', 'github.com'), 'ub.com')
  assert.equal(suffixOf('GITH', 'github.com'), 'ub.com')
  assert.equal(suffixOf('github.com', 'github.com'), '')
  assert.equal(suffixOf('x', 'github.com'), '')
  assert.equal(suffixOf('x', undefined), '')
})

test('newestAsk: a slow answer to an older keystroke never replaces the newer one', async () => {
  const ask = newestAsk()
  const a = ask(), b = ask()
  assert.equal(a(), false, 'the first ask is stale once a second was made')
  assert.equal(b(), true)
  const c = ask()
  assert.equal(b(), false)
  assert.equal(c(), true)
})
