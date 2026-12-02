import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHEAT_SHEET, cheatText, keysText, STARTER_SHORTCUTS } from './shortcuts.js'

test('keys read as symbols on the Mac and as words elsewhere', () => {
  assert.equal(keysText('Mod Shift A', true), '⌘⇧A')
  assert.equal(keysText('Mod Shift A', false), 'Ctrl+Shift+A')
  assert.equal(keysText('Mod Opt 1', true), '⌘⌥1')
  assert.equal(keysText('Mod Opt 1', false), 'Ctrl+Alt+1')
  assert.equal(keysText('Ctrl 1-3', true), '⌃1-3')
  assert.equal(cheatText('then Mod Enter approves', false), 'then Ctrl+Enter approves')
})

test('every shortcut has a key and a description; keys are unique within a group', () => {
  for (const g of CHEAT_SHEET) for (const [k, d, short] of g.rows) {
    assert.ok(k.trim() && d.trim().length >= 4, `${g.group} / ${k}`)
    if (short !== undefined) assert.ok(short.trim(), `${k} short`)
    assert.equal(g.rows.filter(([x]) => x === k).length, 1, `${k} listed twice in ${g.group}`)
  }
})

test('the setup guide shows a short starter list from the same registry', () => {
  const starters = STARTER_SHORTCUTS()
  assert.ok(starters.length >= 8 && starters.length <= 10, `${starters.length} starters`)
  const all = new Set(CHEAT_SHEET.flatMap((g) => g.rows.map(([k]) => k)))
  for (const s of starters) assert.ok(all.has(s.keys), s.keys)
})
