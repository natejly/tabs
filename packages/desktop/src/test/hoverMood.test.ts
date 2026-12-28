import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { hoverMood } from '../renderer/src/components/crewmate/noticed'
import { MOOD_IDS } from '../renderer/src/components/crewmate/geometry'

test('only an idle face notices the mouse', () => {
  assert.equal(hoverMood('idle', true), 'notice')
  assert.equal(hoverMood('idle', false), 'idle')
  for (const m of MOOD_IDS.filter((x) => x !== 'idle')) assert.equal(hoverMood(m, true), m)
})
