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
  assert.match(PRODUCT_PROMPT, /"Working on it"/)
  // The owner asked on 2026-11-12 for an opening sentence on tool tasks in owner chat (reverses 38a0a8a3 for that case only).
  assert.match(PRODUCT_PROMPT, /In chat with the owner, for a task that takes more than a quick tool call, open with one sentence/)
  assert.equal(openerOf('Working on it.'), 'working on it')
  assert.deepEqual(repeatedStockOpeners(['Working on it.', 'Working on it.']), ['working on it'])
  assert.doesNotMatch(PRODUCT_PROMPT, /saying you're on it/)
})
