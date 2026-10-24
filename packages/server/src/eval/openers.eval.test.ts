import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openerOf, repeatedStockOpeners } from '../feel.js'
import { PRODUCT_PROMPT } from '../prompt.js'

test('eval: a stock opener used twice is flagged; a specific first step is not', () => {
  assert.equal(openerOf('On it. Checking the ledger.'), 'on it')
  assert.equal(openerOf('Checking now'), 'checking now')
  assert.deepEqual(repeatedStockOpeners(['On it.', 'The total is 12.']), [])
  assert.deepEqual(repeatedStockOpeners(['On it.', 'On it.']), ['on it'])
  assert.deepEqual(repeatedStockOpeners(['On it.', 'On it, the ledger is open.']), [])
  assert.deepEqual(repeatedStockOpeners(['Checking now.', 'Checking now.']), ['checking now'])
  assert.deepEqual(repeatedStockOpeners(['Pulling Friday from the calendar.', 'On it.']), [])
  assert.match(PRODUCT_PROMPT, /skip the acknowledgement/)
  assert.match(PRODUCT_PROMPT, /names the actual first step/)
  assert.match(PRODUCT_PROMPT, /Never repeat the same opener/)
  assert.doesNotMatch(PRODUCT_PROMPT, /saying you're on it/)
})
