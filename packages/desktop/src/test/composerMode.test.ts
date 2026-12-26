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

test('coding Permissions menu: the same four names, one line each; limits disable and say why', async () => {
  const { codeModeEntries, BOT_SKIP_WHY } = await import('../renderer/src/lib/composerMode')
  const rows = (m: Parameters<typeof codeModeEntries>[0], o?: Parameters<typeof codeModeEntries>[2]) => codeModeEntries(m, () => {}, o) as { label: string; desc: string; checked: boolean; disabled?: boolean }[]
  assert.deepEqual(rows('ask').map((r) => r.label), ['Supervised', 'Auto-accept edits', 'Auto', 'Full access'])
  assert.ok(rows('ask').every((r) => r.desc && !r.disabled))
  assert.deepEqual(rows('act').map((r) => r.checked), [false, false, true, false], 'an old Act on its own session reads as Auto')
  assert.deepEqual(rows('skip', { botSkip: true }).map((r) => [!!r.disabled, r.desc === BOT_SKIP_WHY]), [[true, true], [true, true], [true, true], [false, false]])
  assert.equal(rows('ask', { botStarted: true })[3]!.disabled, true)
})
