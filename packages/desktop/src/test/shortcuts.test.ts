import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { agentForDigit, CHEAT_SHEET, shortcutLabel } from '../renderer/src/lib/shortcuts'
import { LABELS, REBINDABLE } from '../shared/keybindings'

test('labels come from the registry', () => {
  assert.equal(shortcutLabel('stage'), 'I')
  assert.equal(shortcutLabel('details'), '⇧I')
  assert.equal(shortcutLabel('reopen'), '⇧T')
  assert.equal(shortcutLabel('back'), '[')
  assert.equal(shortcutLabel('dev'), null, 'Dev mode (⌘⌥⇧D) has Option: no badge')
  assert.equal(shortcutLabel('agent:3'), '3')
  assert.equal(shortcutLabel('agent:0'), null)
})
test('the cheat sheet names the sidebar keys', () => {
  assert.ok(CHEAT_SHEET.flatMap((g) => g.rows).some(([k, d]) => k === 'Mod B / Mod \\' && d.includes('⌃⌘S')))
})
test('every command that can be rebound has a name, never its raw id', () => {
  assert.deepEqual(REBINDABLE.filter((id) => !LABELS[id]), [])
  const names = REBINDABLE.map((id) => LABELS[id])
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'no two rows read the same')
})
test('KB-1: the guide keeps the sidebar and Settings shortcuts on separate bullets', () => {
  const lines = readFileSync(new URL('../../../../docs/guide/BOATHOUSE.md', import.meta.url), 'utf8').split('\n')
  const side = lines.findIndex((l) => l.startsWith('- Cmd+B or Cmd+\\'))
  assert.ok(side >= 0, 'sidebar bullet exists')
  assert.ok(!lines[side].includes('- Cmd+,'), 'Settings bullet is not glued onto the sidebar bullet')
  assert.ok(lines[side + 1].startsWith('- Cmd+, : Settings'), 'Settings bullet follows on its own line')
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
  for (const k of ['Mod Opt 1', 'Mod Opt 2', 'Mod Opt 3', 'Mod [ / Mod ]', 'Mod Shift B', 'Mod Shift T', 'Mod Shift I', 'Mod Shift C', 'Mod Shift E', 'Mod Opt Shift D', 'Ctrl Tab / Ctrl Shift Tab', 'Mod Shift ] / Mod Shift [', 'Mod J', 'Mod B / Mod \\', 'Mod Opt \\', 'Mod Opt Shift \\', 'Mod Opt [ / Mod Opt ]']) assert.ok(sheet.includes(k), k)
  for (const gone of ['Mod F / Mod K', 'Recent Bots']) assert.ok(!sheet.includes(gone) && !CHEAT_SHEET.some((g) => g.rows.some(([, d]) => d.includes(gone))), gone)
})

/** Chords with no key cap of their own on the sheet, and why. None now: build's BH-3 row "Ctrl Mod S" covers sidebar2. */
const NO_OWN_SHEET_ROW: Record<string, string> = {}

test('every app chord has a description in the one registry the sheet, Settings, setup and the Bot skill read', async () => {
  const { APP_CHORDS } = await import('../shared/appChords')
  const protocol = await import('@boathouse/protocol')
  assert.equal(CHEAT_SHEET, protocol.CHEAT_SHEET, 'the renderer reads protocol\'s list, not a copy')
  const keys = new Set(CHEAT_SHEET.flatMap((g) => g.rows.flatMap(([k]) => k.split(' / '))))
  const sheetKey = (c: string) => c.replace(/\+(?=.)/g, ' ').replace(/\bAlt\b/, 'Opt').replace('ArrowUp', 'Up').replace('ArrowDown', 'Down')
  for (const [id, c] of Object.entries(APP_CHORDS)) {
    if (/^(agent|section):\d$/.test(id)) continue // ranges: Mod 1-9, Ctrl 1-3
    if (id in NO_OWN_SHEET_ROW) continue
    assert.ok(keys.has(sheetKey(c)), `${id} (${c}) has no row in CHEAT_SHEET`)
  }
  assert.ok(keys.has('Mod 1-9') && keys.has('Ctrl 1-3'))
  const { VIEWS } = await import('../renderer/src/lib/nav')
  assert.deepEqual(Object.keys(APP_CHORDS).filter((id) => id.startsWith('section:')), VIEWS.map((_, i) => `section:${i + 1}`), 'one Ctrl+digit chord per section, no more')
  assert.equal(Object.keys(APP_CHORDS).filter((id) => id.startsWith('agent:')).length, 9)
  for (const g of CHEAT_SHEET) for (const [k, d] of g.rows) assert.ok(k && d.trim().length >= 4, `${g.group} / ${k} needs a description`)
})

test('chordText spells an Alt chord for each platform', async () => {
  const { chordText } = await import('../renderer/src/lib/shortcuts')
  assert.equal(chordText('splitright', true), '⌘⌥\\')
  assert.equal(chordText('splitdown', false), 'Ctrl+Alt+Shift+\\')
  assert.equal(chordText('nope', true), null)
})
