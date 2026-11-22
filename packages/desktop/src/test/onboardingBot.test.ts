import assert from 'node:assert/strict'
import test from 'node:test'
import { COLORS } from '../renderer/src/lib/bean'
import { botInput, botPatch, botNameOk, ROLE_MAX } from '../renderer/src/components/onboarding/bot'

const hexes = Object.values(COLORS)

test('botNameOk: 1..40 non-blank', () => {
  assert.equal(botNameOk('  '), false)
  assert.equal(botNameOk('Ada'), true)
  assert.equal(botNameOk('x'.repeat(40)), true)
  assert.equal(botNameOk('x'.repeat(41)), false)
})

test('botInput: trimmed name, palette color, role becomes "Your job: ..." capped, empty role omits instructions', () => {
  const a = botInput({ name: ' Ada ', color: hexes[2]!, role: ' keep my inbox in order ' })
  assert.deepEqual(a, { name: 'Ada', color: hexes[2], instructions: 'Your job: keep my inbox in order' })
  assert.equal('instructions' in botInput({ name: 'Ada', color: hexes[0]!, role: '  ' }), false)
  assert.equal(botInput({ name: 'Ada', color: hexes[0]!, role: 'r'.repeat(500) }).instructions, `Your job: ${'r'.repeat(ROLE_MAX)}`)
  assert.ok(hexes.includes(botInput({ name: 'Ada', color: '#123456', role: '' }).color as never)) // non-palette falls back
})

test('botPatch: only changed fields', () => {
  const cur = { name: 'Ada', color: hexes[1]!, instructions: 'Your job: x' }
  assert.deepEqual(botPatch(cur, { name: 'Ada', color: hexes[1]!, role: 'x' }), {})
  assert.deepEqual(botPatch(cur, { name: 'Bo', color: hexes[1]!, role: 'x' }), { name: 'Bo' })
  assert.deepEqual(botPatch(cur, { name: 'Ada', color: hexes[3]!, role: 'y' }), { color: hexes[3], instructions: 'Your job: y' })
})
