import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTEXT_LIMITS, CONTEXT_PRESETS, type ResolvedContext } from '@boathouse/protocol'
import { choicesFor, FIELDS, overrideOf, presetOf } from '../renderer/src/lib/context'

test('every choice sits inside the server limits, and every preset value is a choice', () => {
  for (const f of FIELDS) {
    const [lo, hi] = CONTEXT_LIMITS[f.key]
    for (const c of f.choices) assert.ok(c >= lo && c <= hi, `${f.key} ${c}`)
    for (const p of Object.values(CONTEXT_PRESETS)) assert.ok(f.choices.includes(p[f.key]), `${f.key} ${p[f.key]}`)
  }
})

test('presetOf recognises presets and custom edits', () => {
  assert.equal(presetOf(CONTEXT_PRESETS.balanced), 'balanced')
  assert.equal(presetOf(CONTEXT_PRESETS.lean), 'lean')
  assert.equal(presetOf({ ...CONTEXT_PRESETS.balanced, clearKeep: 12 }), 'custom')
})

test('a value set through the API still shows in its select; overrides are only the differences', () => {
  const f = FIELDS.find((x) => x.key === 'ownWakeLines')!
  assert.deepEqual(choicesFor(f, 100).includes(100), true)
  const v: ResolvedContext = { ...CONTEXT_PRESETS.balanced, ownWakeLines: 32, toolSearch: 'local' }
  assert.deepEqual(overrideOf(v, CONTEXT_PRESETS.balanced), { ownWakeLines: 32, toolSearch: 'local' })
  assert.deepEqual(overrideOf(CONTEXT_PRESETS.balanced, CONTEXT_PRESETS.balanced), {})
})

test('retrieveExcerpts is not part of a preset', () => {
  assert.equal(presetOf({ ...CONTEXT_PRESETS.lean, retrieveExcerpts: true }), 'lean')
  assert.equal(presetOf({ ...CONTEXT_PRESETS.balanced, retrieveExcerpts: false }), 'balanced')
})
