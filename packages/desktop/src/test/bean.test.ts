import assert from 'node:assert/strict'
import test from 'node:test'
import { bladeFor, COLORS, deriveBlade, inkFor, lum } from '../renderer/src/lib/bean'

test('deriveBlade is deterministic and picks from the palette', () => {
  assert.deepEqual(deriveBlade('agent-1'), deriveBlade('agent-1'))
  const ids = Array.from({ length: 200 }, (_, i) => `id-${i}`)
  for (const id of ids) assert.ok(deriveBlade(id).base in COLORS)
  assert.equal(new Set(ids.map((i) => deriveBlade(i).base)).size, 8)
})

test('eye ink is readable on every color', () => {
  for (const hex of Object.values(COLORS)) {
    const [x, y] = [lum(hex), lum(inkFor(hex))].sort((p, q) => q - p)
    assert.ok((x + 0.05) / (y + 0.05) >= 4.5, hex)
  }
})

test('bladeFor honours a palette color, else derives from the id', () => {
  assert.equal(bladeFor({ id: 'x', color: COLORS.coral }).base, 'coral')
  assert.deepEqual(bladeFor({ id: 'x', color: '#8b8b8b' }), { ...deriveBlade('x'), pattern: 'solid' })
  assert.deepEqual(bladeFor({ id: 'x', color: '#123456' }), { ...deriveBlade('x'), pattern: 'solid' })
  assert.deepEqual(bladeFor({ id: 'x' }), { ...deriveBlade('x'), pattern: 'solid' })
  assert.deepEqual(bladeFor({ name: 'n' }), { ...deriveBlade('n'), pattern: 'solid' })
})
