import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replacementAt } from '../renderer/src/lib/textReplace'

const items = [{ on: 1, replace: 'omw', with: 'On my way!' }, { on: 0, replace: 'off', with: 'x' }]
test('a word closed by a delimiter is replaced; disabled, unknown and mid-word are not', () => {
  assert.deepEqual(replacementAt('so omw ', 7, ' ', items), { from: 3, to: 6, text: 'On my way!' })
  assert.deepEqual(replacementAt('omw.', 4, '.', items), { from: 0, to: 3, text: 'On my way!' })
  assert.equal(replacementAt('off ', 4, ' ', items), null)
  assert.equal(replacementAt('xomw ', 5, ' ', items), null)
  assert.equal(replacementAt('omw', 3, 'w', items), null)
})
