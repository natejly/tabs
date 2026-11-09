import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js' // first: loads the plugin graph in its normal order
import google from './index.js'

// S10: Google adds the event to a guest's calendar even with sendUpdates:none, so attendees make calendar_update outbound.
test('calendar_update with attendees is outbound; without them it is a plain write', () => {
  makeCtx(new FakeClaude([])).cleanup()
  const def = google.tools.find((t) => t.name === 'calendar_update')!
  assert.ok(google.outbound?.includes('calendar_update'))
  assert.equal(def.outboundIf!({ id: 'e1', attendees: ['bob@x.com'] }), true)
  assert.equal(def.outboundIf!({ id: 'e1', attendees: [] }), false)
  assert.equal(def.outboundIf!({ id: 'e1', title: 'New title' }), false)
})

test('E13: calendar_create is a write, outbound only with attendees', () => {
  makeCtx(new FakeClaude([])).cleanup()
  const def = google.tools.find((t) => t.name === 'calendar_create')!
  assert.equal(def.write, true)
  assert.ok(google.outbound?.includes('calendar_create'))
  assert.equal(def.outboundIf!({ attendees: ['a@b.com'] }), true)
  assert.equal(def.outboundIf!({}), false)
})
