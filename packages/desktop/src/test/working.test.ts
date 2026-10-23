import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showWorking } from '../renderer/src/lib/working'

test('working… shows as soon as a send is pending, and while thinking or working, except in Tweaker mode', () => {
  assert.equal(showWorking('idle', true, false), true)
  assert.equal(showWorking('thinking', false, false), true)
  assert.equal(showWorking('working', false, false), true)
  assert.equal(showWorking('idle', false, false), false)
  assert.equal(showWorking('waiting', false, false), false)
  assert.equal(showWorking('thinking', true, true), false)
})
