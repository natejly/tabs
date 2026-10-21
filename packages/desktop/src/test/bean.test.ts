import assert from 'node:assert/strict'
import test from 'node:test'
import { PATTERNS, contrast, deriveBlade } from '../renderer/src/lib/bean'

test('deriveBlade is deterministic, varied, and the accent contrasts the base', () => {
  assert.deepEqual(deriveBlade('agent-1'), deriveBlade('agent-1'))
  const ids = Array.from({ length: 200 }, (_, i) => `id-${i}`)
  for (const id of ids) {
    const b = deriveBlade(id)
    assert.notEqual(b.accent, b.base)
    assert.ok(contrast(b.accent, b.base) >= 2)
    assert.ok(PATTERNS.includes(b.pattern))
  }
  assert.ok(new Set(ids.map((i) => JSON.stringify(deriveBlade(i)))).size > 20)
})
