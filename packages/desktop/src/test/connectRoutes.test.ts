import assert from 'node:assert/strict'
import test from 'node:test'
import type { AnyProviderId, ProviderInfo } from '@boathouse/protocol'
import { anyRouteReady, FAIL, HINT_ROUTES, hintOn, localOn, OK } from '../renderer/src/components/onboarding/connectLogic'

const p = (id: AnyProviderId, connected: boolean): ProviderInfo => ({ id, name: id, connected, source: null, models: [] })

test('Connect: a local server, Cursor or Grok alone lets the step continue (no sign-in needed)', () => {
  assert.equal(anyRouteReady([], false, false), false)
  assert.equal(anyRouteReady([p('local', false), p('cursor', false)], false, false), false)
  assert.equal(anyRouteReady([p('local', true)], false, false), true)
  assert.equal(anyRouteReady([p('cursor', true)], false, false), true)
  assert.equal(anyRouteReady([p('grok', true)], false, false), true)
  assert.equal(anyRouteReady([], true, false), true)
  assert.equal(anyRouteReady([], false, true), true)
})

test('Connect: local row and hint rows read the provider list; the hint rows are a known list', () => {
  assert.equal(localOn([p('local', true)]), true)
  assert.equal(localOn([p('cursor', true)]), false)
  assert.deepEqual(HINT_ROUTES.map((h) => h.id), ['cursor', 'grok'])
  assert.equal(hintOn([p('grok', true)], 'grok'), true)
  assert.equal(hintOn([p('grok', true)], 'cursor'), false)
  assert.ok(OK.local && FAIL.local)
})
