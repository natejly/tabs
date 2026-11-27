import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadRailHidden, RAIL_HIDDEN_KEY, saveRailHidden } from '../renderer/src/lib/railHidden'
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
  assert.ok(CHEAT_SHEET.some((g) => g.rows.some(([k]) => k.split(' / ').includes('Mod \\'))))
})

test('Cmd+B toggles the sidebar (Cmd+\\ is the alias): one registry entry each, one cheat-sheet row', () => {
  assert.deepEqual(SHORTCUTS.sidebar, { key: 'B' })
  assert.equal(CHEAT_SHEET.flatMap((g) => g.rows).filter(([k]) => k.split(' / ').includes('Mod B')).length, 1)
})

test('cheat sheet text shows chords as glyphs, never "Mod N"', async () => {
  const { cheatText } = await import('../renderer/src/lib/shortcuts')
  assert.equal(cheatText('Open anything (same as Mod N)', true), 'Open anything (same as ⌘N)')
  assert.equal(cheatText('same as Mod Shift P.', false), 'same as Ctrl+Shift+P.')
  for (const g of CHEAT_SHEET) for (const [, d] of g.rows) assert.doesNotMatch(cheatText(d, true), /\bMod\b/)
})
