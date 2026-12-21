import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast, MATE_COLORS, plainAct } from '@boathouse/protocol'
import { contrastOn } from '../renderer/src/lib/botColor'
import { CHEAT_SHEET } from '../renderer/src/lib/shortcuts'
import { CODE_KEYS } from '../renderer/src/plugins/claude-code/tab/keys'
import { folderCaseCollision } from '../renderer/src/lib/library'

test('Save text picked from the tint is readable (4.5:1) on every Crewmate colour', () => {
  for (const c of Object.values(MATE_COLORS)) assert.ok(contrast(contrastOn(c), c) >= 4.5, c)
  assert.equal(contrastOn('#000000'), '#ffffff')
  assert.equal(contrastOn('#ffffff'), '#0b0b10')
})

test('cheat sheet: no Shift+Tab claim, every coding key is listed, Mod . says coding sessions', () => {
  const rows = CHEAT_SHEET.flatMap((g) => g.rows)
  assert.ok(!rows.some(([k]) => /^Shift Tab/.test(k)))
  const group = CHEAT_SHEET.find((g) => /^Coding session/.test(g.group))!
  const keys = group.rows.map(([k]) => k).join(' | ')
  for (const k of ['/', 'Mod Shift A', 'Mod Shift .', 'Mod Opt Left', 'Mod Shift D', 'Mod Shift O', 'Mod Shift J']) assert.ok(keys.includes(k), k)
  // next and prev share a row; the sheet has since gained rows (pin, copy PR, provider keys, terminal copy/paste), so the group is at least that long
  assert.ok(group.rows.length >= CODE_KEYS.length - 1, `${group.rows.length} rows for ${CODE_KEYS.length} keys`)
  assert.match(rows.find(([k]) => k === 'Mod .')![1], /coding sessions/)
})

test('New folder: a name that differs only by case from an existing folder collides', () => {
  assert.equal(folderCaseCollision('projects', ['Projects'], []), 'Projects')
  assert.equal(folderCaseCollision('Projects', ['Projects'], []), null)
  assert.equal(folderCaseCollision('docs/Sub', [], ['Docs/Sub/a.md']), 'Docs')
  assert.equal(folderCaseCollision('new', ['Projects'], ['a.md']), null)
  assert.equal(folderCaseCollision('a/b', ['A'], []), 'A')
})

test('a tool name is not an act: EnterWorktree reads as the act', () => {
  assert.equal(plainAct('EnterWorktree', 'Create worktree greeting-18c and work there'), 'Create worktree greeting-18c')
  assert.equal(plainAct('ExitWorktree'), 'Leave the worktree')
  assert.equal(plainAct('Edit app.ts'), 'Edit app.ts')
})
