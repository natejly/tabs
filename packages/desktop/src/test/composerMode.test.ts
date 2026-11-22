import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isModeCycleKey, modeLabel, modeOf, modePatch, nextMode } from '../renderer/src/lib/composerMode'

test('modeOf: Skip wins, else the Bot override, else the global level', () => {
  assert.equal(modeOf(undefined, 'careful'), 'ask')
  assert.equal(modeOf({ autonomy: 'balanced' }, 'careful'), 'review')
  assert.equal(modeOf({ autonomy: 'high' }, 'careful'), 'act')
  assert.equal(modeOf({ autonomy: 'high', skipPermissions: true }, 'careful'), 'skip')
})

test('modeLabel: level names, Plan tag, Skip', () => {
  assert.equal(modeLabel('ask', false), 'Ask first')
  assert.equal(modeLabel('review', false), 'Auto')
  assert.equal(modeLabel('review', true), 'Auto · Plan')
  assert.equal(modeLabel('act', false), 'Act on its own')
  assert.equal(modeLabel('skip', false), 'Skip permissions')
})

test('cycle: Ask, Auto, Act, back to Ask; never enters Skip', () => {
  assert.deepEqual(['ask', 'review', 'act', 'skip'].map((m) => nextMode(m as never)), ['review', 'act', 'ask', 'ask'])
  for (const m of ['ask', 'review', 'act', 'skip'] as const) assert.notEqual(nextMode(m), 'skip')
})

test('modePatch: levels clear Skip, Skip sets it', () => {
  assert.equal(modePatch('act').skipPermissions, false)
  assert.equal(modePatch('skip').skipPermissions, true)
  assert.equal(modePatch('review').autoMode, true)
})

test('cycle key is Mod+Shift+M only', () => {
  const k = { key: 'M', shiftKey: true, metaKey: true, ctrlKey: false, altKey: false }
  assert.equal(isModeCycleKey(k, true), true)
  assert.equal(isModeCycleKey({ ...k, key: 'Tab' }, true), false)
  assert.equal(isModeCycleKey({ ...k, metaKey: false, ctrlKey: true }, true), false)
})

test('one vocabulary: the menu levels are the Settings steps', async () => {
  const { PERMISSION_STEPS } = await import('@boathouse/protocol')
  const { LEVEL_ITEMS } = await import('../renderer/src/lib/composerMode')
  assert.deepEqual(LEVEL_ITEMS.map((l) => l.label), PERMISSION_STEPS.map((p) => p.label))
})
