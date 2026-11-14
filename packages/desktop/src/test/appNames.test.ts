import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nameForId } from '../renderer/src/context'

test('nameForId uses the current crew name for a crew-targeted routine', () => {
  assert.equal(nameForId([], [{ id: 'crew', name: 'Renamed crew' }] as never, 'crew'), 'Renamed crew')
})
