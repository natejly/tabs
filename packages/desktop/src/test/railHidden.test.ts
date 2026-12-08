import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hideOnPick, loadRailHidden, railHidden, railPicked, restoreAfterFullScreen, setRailHidden, RAIL_HIDDEN_KEY, saveRailHidden } from '../renderer/src/lib/railHidden'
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

test('hideOnPick: only in native full screen and only while the rail is shown', () => {
  assert.equal(hideOnPick(true, false), true)
  assert.equal(hideOnPick(false, false), false)
  assert.equal(hideOnPick(true, true), false)
})

test('railPicked hides in full screen only; leaving full screen restores only an auto-hide', () => {
  const attrs = new Set<string>()
  const el = { setAttribute: (k: string) => void attrs.add(k), removeAttribute: (k: string) => void attrs.delete(k), toggleAttribute: (k: string, v: boolean) => void (v ? attrs.add(k) : attrs.delete(k)), classList: { contains: () => false } }
  const g = globalThis as Record<string, unknown>
  g.document = { documentElement: el }; g.localStorage = mem()
  setRailHidden(false)
  railPicked(false); assert.equal(railHidden(), false)
  restoreAfterFullScreen(); assert.equal(railHidden(), false)
  railPicked(true); assert.equal(railHidden(), true); assert.ok(attrs.has('data-rail-hidden'))
  restoreAfterFullScreen(); assert.equal(railHidden(), false)
  setRailHidden(true); restoreAfterFullScreen(); assert.equal(railHidden(), true) // a manual hide stays
  railPicked(true); assert.equal(railHidden(), true)
  setRailHidden(false); setRailHidden(true); restoreAfterFullScreen(); assert.equal(railHidden(), true) // a manual choice after an auto-hide wins
  setRailHidden(false)
})
