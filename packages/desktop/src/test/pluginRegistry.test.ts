import assert from 'node:assert/strict'
import { test } from 'node:test'
import google from '../renderer/src/plugins/google'
import { collect, pluginDecisionWidgets } from '../renderer/src/plugins/registry'
import { decisionWidget } from '../renderer/src/lib/visibility'
import * as shim from '../renderer/src/plugins/google/widgets'
import * as real from '../renderer/src/plugins/google/widgets'
import * as accShim from '../renderer/src/plugins/google/accountsLib'
import * as accReal from '../renderer/src/plugins/google/accountsLib'
import * as calShim from '../renderer/src/plugins/google/calgrid'
import * as calReal from '../renderer/src/plugins/google/calgrid'

// import.meta.glob is vite-only: under tsx the registries take their static fallback, so collect() is tested directly too.
test('collect merges decision widget types', () => {
  assert.deepEqual([...collect([{ id: 'x', decisionWidgets: ['x.a'] }, { id: 'y' }])], ['x.a'])
})

// rows.ts pulls WidgetCard -> widgets/registry (import.meta.glob at load), so it can't be imported under node; the build covers it.
test('Google owns its decision widgets', () => {
  assert.ok(google.decisionWidgets!.every((t) => pluginDecisionWidgets.has(t)))
})

test('decisionWidget keeps its truth table', () => {
  assert.equal(decisionWidget('google.event'), true)
  assert.equal(decisionWidget('google.draft'), true)
  assert.equal(decisionWidget('computer.delivered'), true)
  assert.equal(decisionWidget('core.confirm'), true)
  assert.equal(decisionWidget('google.email'), false)
  assert.equal(decisionWidget('nope.unknown'), false)
})

test('old import paths re-export the same objects', () => {
  assert.equal(shim.renderers, real.renderers)
  assert.equal(shim.reviews, real.reviews)
  assert.ok(Object.keys(shim.renderers).includes('google.event'))
  for (const k of Object.keys(accReal)) assert.equal((accShim as Record<string, unknown>)[k], (accReal as Record<string, unknown>)[k], k)
  for (const k of Object.keys(calReal)) assert.equal((calShim as Record<string, unknown>)[k], (calReal as Record<string, unknown>)[k], k)
})
