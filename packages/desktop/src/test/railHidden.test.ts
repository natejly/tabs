import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadRailHidden, nextRailStep, RAIL_HIDDEN_KEY, saveRailHidden } from '../renderer/src/lib/railHidden'
import { SHORTCUTS, CHEAT_SHEET } from '../renderer/src/lib/shortcuts'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }

test('hidden state persists and defaults to shown', () => {
  const st = mem()
  assert.equal(loadRailHidden(st), false)
  saveRailHidden(true, st); assert.equal(st.getItem(RAIL_HIDDEN_KEY), '1'); assert.equal(loadRailHidden(st), true)
  saveRailHidden(false, st); assert.equal(loadRailHidden(st), false)
  assert.equal(loadRailHidden({ getItem: () => { throw new Error('blocked') }, setItem() {}, removeItem() {} }), false)
})

test('Cmd+\\ is unique in the registry and listed in the cheat sheet', () => {
  assert.equal(Object.values(SHORTCUTS).filter((s) => s.key === '\\' && !s.shift).length, 1)
  assert.ok(CHEAT_SHEET.some((g) => g.rows.some(([k]) => k === 'Mod \\')))
})

test('Cmd+B cycles full -> icons -> hidden -> full', () => {
  assert.equal(nextRailStep(false, true), 'icons')
  assert.equal(nextRailStep(false, false), 'hidden')
  assert.equal(nextRailStep(true, false), 'wide')
  assert.equal(nextRailStep(true, true), 'wide')
})
