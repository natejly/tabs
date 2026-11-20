import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SearchHit } from '@boathouse/protocol'
import { HIT_GROUPS, hitTarget, layout, killCommand, paletteCmds, SECTIONS, settingsEntries } from '../renderer/src/lib/palette'

const cmds = [{ label: 'Hands-free voice', run: 'talk' }, { label: 'Template: Researcher', run: 'template:r' }, { label: 'Start a task', run: 'start-task' }, { label: 'Resume setup', run: 'resume-setup' }]

test('paletteCmds: nothing by default, everything findable once typed', () => {
  assert.deepEqual(paletteCmds(cmds, '', true), [])
  assert.deepEqual(paletteCmds(cmds, 'hands', true).map((c) => c.run), ['talk', 'start-task'])
  assert.deepEqual(paletteCmds(cmds, 'hands', false).map((c) => c.run), ['start-task'])
  assert.deepEqual(paletteCmds(cmds, 'templ', true).map((c) => c.run), ['template:r', 'start-task'])
  assert.deepEqual(paletteCmds(cmds, 'resume', true).map((c) => c.run), ['start-task', 'resume-setup'])
})

test('paletteCmds: keywords match as a substring, never fuzzy', () => {
  const all = [{ label: 'Go to Files', run: 'library', keywords: 'library' }, { label: 'Start a task', run: 'start-task' }]
  for (const q of ['files', 'library', 'lib', ' Library ']) assert.ok(paletteCmds(all, q, true).some((c) => c.run === 'library'), q)
  assert.ok(!paletteCmds(all, 'banana', true).some((c) => c.run === 'library'))
  assert.ok(!paletteCmds(all, 'lry', true).some((c) => c.run === 'library'))
  assert.deepEqual(paletteCmds(all, '', true), [])
})

test('settingsEntries: empty by default, Dev mode pages gated', () => {
  assert.deepEqual(settingsEntries('', true), [])
  assert.ok(settingsEntries('bots', false).some((s) => s.id === 'bots'))
  assert.ok(settingsEntries('priv', false).some((s) => s.id === 'privacy'))
  assert.ok(!settingsEntries('context', false).some((s) => s.id === 'advanced/context'))
  assert.ok(settingsEntries('context', true).some((s) => s.id === 'advanced/context'))
})

test('layout: skips empty sections, flags the first row of each, keeps keyboard order', () => {
  const rows = layout([{ label: 'Bots', items: ['a', 'b'] }, { label: 'Chats', items: [] }, { label: 'Actions', items: ['c'] }])
  assert.deepEqual(rows.map((r) => [r.label, r.first, r.item]), [['Bots', true, 'a'], ['Bots', false, 'b'], ['Actions', true, 'c']])
  assert.deepEqual([...SECTIONS], ['Bots', 'Chats', 'Files', 'Library', 'Memory', 'Tasks', 'Routines', 'Actions', 'Apps', 'Settings'])
})

test('HIT_GROUPS: order of the typed-search sections', () => {
  assert.deepEqual(HIT_GROUPS.map((g) => g.kind), ['chat', 'file', 'library', 'memory', 'task', 'routine'])
  assert.deepEqual([...SECTIONS].slice(1, 7), HIT_GROUPS.map((g) => g.label))
})

test('hitTarget: where each kind of hit opens', () => {
  const h = (o: Partial<SearchHit> & Pick<SearchHit, 'kind'>): SearchHit => ({ id: 'x', title: 'T', ...o })
  assert.deepEqual(hitTarget(h({ kind: 'chat', agentId: 'a', entryId: 'e' })), { to: 'chat', agentId: 'a', entryId: 'e' })
  assert.equal(hitTarget(h({ kind: 'chat' })), undefined)
  assert.deepEqual(hitTarget(h({ kind: 'file', fileType: 'canvas', version: 2, agentId: 'a' })), { to: 'panel', item: { type: 'canvas', id: 'x', title: 'T', version: 2 }, agentId: 'a' })
  assert.deepEqual(hitTarget(h({ kind: 'library', open: { type: 'file', id: 'f', fileKind: 'pdf' } })), { to: 'panel', item: { type: 'file', id: 'f', title: 'T', version: undefined, kind: 'pdf' }, agentId: undefined })
  assert.deepEqual(hitTarget(h({ kind: 'library', external: { url: 'https://docs.google.com/d', provider: 'google' } })), { to: 'external', url: 'https://docs.google.com/d' })
  assert.equal(hitTarget(h({ kind: 'library' })), undefined)
  assert.deepEqual(hitTarget(h({ kind: 'memory' })), { to: 'nav', page: 'settings:memory', reveal: 'memory-x', agentId: undefined })
  assert.deepEqual(hitTarget(h({ kind: 'task' })), { to: 'nav', page: 'settings:routines', reveal: 'task-x' })
  assert.deepEqual(hitTarget(h({ kind: 'routine' })), { to: 'nav', page: 'settings:routines', reveal: 'routine-x' })
  // a coding task opens its Bot's chat on the Coding tab, not Settings > Routines
  const cli = { id: 'x', kind: 'cli', handle: 'claude-code:s9' }
  assert.deepEqual(hitTarget(h({ kind: 'task', agentId: 'a' }), [cli]), { to: 'chat', agentId: 'a', pane: 'Coding', focus: 's9' })
  assert.deepEqual(hitTarget(h({ kind: 'task', agentId: 'a' }), [{ id: 'x', kind: 'cli' }]), { to: 'chat', agentId: 'a', pane: 'Coding', focus: 'x' })
  assert.deepEqual(hitTarget(h({ kind: 'task' }), [cli]), { to: 'nav', page: 'settings:routines', reveal: 'task-x' }) // no Bot to open
  assert.deepEqual(hitTarget(h({ kind: 'task', agentId: 'a' }), [{ id: 'x', kind: 'shell' }]), { to: 'nav', page: 'settings:routines', reveal: 'task-x' })
})

test('killCommand: only a deliberate prefix of Stop all / Resume, never a fuzzy hit', () => {
  const stop = { label: 'Stop all' }, resume = { label: 'Resume' }
  for (const q of ['opal', 'sal', 'st', '', '  ']) assert.equal(killCommand(q, false, stop, resume), null, q)
  for (const q of ['stop', 'Stop all', 'sto']) assert.equal(killCommand(q, false, stop, resume), stop, q)
  for (const q of ['stop', 'stop all']) assert.equal(killCommand(q, true, stop, resume), null, q)
  assert.equal(killCommand('resume', true, stop, resume), resume)
  assert.equal(killCommand('res', true, stop, resume), resume)
  assert.equal(killCommand('resume', false, stop, resume), null)
})
