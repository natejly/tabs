import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupName, sessionVariant, startVariant, toggleExtra } from '../renderer/src/lib/sendVariants'

const k = (o: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('start box: mod+Enter and mod+Alt+Enter start in the background; plain and shifted do not', () => {
  assert.equal(startVariant(k({ metaKey: true }), true), 'background')
  assert.equal(startVariant(k({ metaKey: true, altKey: true }), true), 'background')
  assert.equal(startVariant(k({ ctrlKey: true }), false), 'background')
  assert.equal(startVariant(k(), true), null)
  assert.equal(startVariant(k({ metaKey: true, shiftKey: true }), true), null)
  assert.equal(startVariant(k({ ctrlKey: true }), true), null)
})
test('session box: mod+Enter sends and opens next only when idle; mod+Alt+Enter always', () => {
  assert.equal(sessionVariant(k({ metaKey: true }), true, false), 'next')
  assert.equal(sessionVariant(k({ metaKey: true }), true, true), null)
  assert.equal(sessionVariant(k({ metaKey: true, altKey: true }), true, true), 'next')
})
test('shift-click toggles extras and never adds the primary', () => {
  const p = { engine: 'claude-code' as const, model: 'm1' }
  assert.deepEqual(toggleExtra([], p, p), [])
  const one = toggleExtra([], p, { engine: 'codex' as const, model: 'm2' })
  assert.equal(one.length, 1)
  assert.deepEqual(toggleExtra(one, p, { engine: 'codex' as const, model: 'm2' }), [])
})
test('group name is the first line, cut', () => {
  assert.equal(groupName('fix it\nmore'), 'fix it')
  assert.equal(groupName('  '), 'Several models')
  assert.equal(groupName('x'.repeat(80)).length, 48)
})
