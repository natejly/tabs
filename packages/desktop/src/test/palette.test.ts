import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layout, paletteCmds, SECTIONS, settingsEntries } from '../renderer/src/lib/palette'

const cmds = [{ label: 'Hands-free voice', run: 'talk' }, { label: 'Template: Researcher', run: 'template:r' }, { label: 'Start a task', run: 'start-task' }, { label: 'Resume setup', run: 'resume-setup' }]

test('paletteCmds: nothing by default, everything findable once typed', () => {
  assert.deepEqual(paletteCmds(cmds, '', true), [])
  assert.deepEqual(paletteCmds(cmds, 'hands', true).map((c) => c.run), ['talk', 'start-task'])
  assert.deepEqual(paletteCmds(cmds, 'hands', false).map((c) => c.run), ['start-task'])
  assert.deepEqual(paletteCmds(cmds, 'templ', true).map((c) => c.run), ['template:r', 'start-task'])
  assert.deepEqual(paletteCmds(cmds, 'resume', true).map((c) => c.run), ['start-task', 'resume-setup'])
})

test('settingsEntries: empty by default, Dev mode pages gated', () => {
  assert.deepEqual(settingsEntries('', true), [])
  assert.ok(settingsEntries('rout', false).some((s) => s.id === 'routines'))
  assert.ok(!settingsEntries('approv', false).some((s) => s.id === 'approvals'))
  assert.ok(settingsEntries('approv', true).some((s) => s.id === 'approvals'))
})

test('layout: skips empty sections, flags the first row of each, keeps keyboard order', () => {
  const rows = layout([{ label: 'Bots', items: ['a', 'b'] }, { label: 'Chats', items: [] }, { label: 'Actions', items: ['c'] }])
  assert.deepEqual(rows.map((r) => [r.label, r.first, r.item]), [['Bots', true, 'a'], ['Bots', false, 'b'], ['Actions', true, 'c']])
  assert.deepEqual([...SECTIONS], ['Bots', 'Chats', 'Files', 'Tasks', 'Routines', 'Actions', 'Apps', 'Settings'])
})
