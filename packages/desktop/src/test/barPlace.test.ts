import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { barPlace } from '../renderer/src/lib/barPlace'

const m = { owner: true, room: 400, headroom: 200, barW: 220, barH: 30 }
test('the owner\'s bar sits beside the bubble while there is room, else above it', () => {
  assert.equal(barPlace(m), 'side')
  assert.equal(barPlace({ ...m, room: 224 }), 'side')
  assert.equal(barPlace({ ...m, room: 223 }), 'top')
  assert.equal(barPlace({ ...m, owner: false }), 'top') // a reply can span the column
})
test('a message at the very top gets its bar underneath, where nothing cuts it', () => {
  assert.equal(barPlace({ ...m, owner: false, headroom: 16 }), 'under')
  assert.equal(barPlace({ ...m, room: 0, headroom: 16 }), 'under')
  assert.equal(barPlace({ ...m, headroom: 0 }), 'side') // beside the bubble needs no headroom
})
