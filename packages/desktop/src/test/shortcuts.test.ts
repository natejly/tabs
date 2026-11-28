import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentForDigit, CHEAT_SHEET, shortcutLabel } from '../renderer/src/lib/shortcuts'

test('labels come from the registry', () => {
  assert.equal(shortcutLabel('stage'), 'I')
  assert.equal(shortcutLabel('details'), '⇧I')
  assert.equal(shortcutLabel('reopen'), '⇧T')
  assert.equal(shortcutLabel('back'), '[')
  assert.equal(shortcutLabel('dev'), null, 'Dev mode (⌘⌥⇧D) has Option: no badge')
  assert.equal(shortcutLabel('agent:3'), '3')
  assert.equal(shortcutLabel('agent:0'), null)
})
test('digit maps to sidebar position', () => {
  assert.equal(agentForDigit('1', ['a', 'b']), 'a')
  assert.equal(agentForDigit('2', ['a', 'b']), 'b')
  assert.equal(agentForDigit('3', ['a', 'b']), undefined)
  assert.equal(agentForDigit('0', ['a']), undefined)
})

test('no two chords are the same, and every cheat-sheet chord says what the registry says', async () => {
  const { APP_CHORDS } = await import('../shared/appChords')
  const seen = new Map<string, string>()
  for (const [id, c] of Object.entries(APP_CHORDS)) { assert.equal(seen.get(c), undefined, `${id} and ${seen.get(c)} share ${c}`); seen.set(c, id) }
  const sheet = CHEAT_SHEET.flatMap((g) => g.rows.map(([k]) => k)).join(' | ')
  for (const k of ['Mod Opt 1', 'Mod Opt 2', 'Mod Opt 3', 'Mod [ / Mod ]', 'Mod Shift B', 'Mod Shift T', 'Mod Shift I', 'Mod Shift C', 'Mod Shift E', 'Mod Opt Shift D', 'Ctrl Tab / Ctrl Shift Tab', 'Mod Shift ] / Mod Shift [', 'Mod J', 'Mod B / Mod \\']) assert.ok(sheet.includes(k), k)
  for (const gone of ['Mod Opt B', 'Mod F / Mod K', 'Recent Bots']) assert.ok(!sheet.includes(gone) && !CHEAT_SHEET.some((g) => g.rows.some(([, d]) => d.includes(gone))), gone)
})
