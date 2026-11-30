import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SearchHit } from '@boathouse/protocol'
import { hitTarget, settingsEntries, SWITCH_BACKEND } from '../renderer/src/lib/palette'

test('settingsEntries: every page listed, Dev mode pages gated', () => {
  assert.ok(settingsEntries(false).some((s) => s.id === 'safety'))
  assert.ok(settingsEntries(false).some((s) => s.id === 'advanced'))
  assert.ok(!settingsEntries(false).some((s) => s.id === 'advanced/tuning'))
  assert.ok(settingsEntries(true).some((s) => s.id === 'advanced/tuning'))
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
  assert.deepEqual(hitTarget(h({ kind: 'task' })), { to: 'nav', page: 'settings:bots', reveal: 'task-x' })
  assert.deepEqual(hitTarget(h({ kind: 'routine' })), { to: 'nav', page: 'settings:bots', reveal: 'routine-x' })
  // a coding task opens its Bot's chat (the card lives there), not Settings > Routines
  const cli = { id: 'x', kind: 'cli', handle: 'claude-code:s9' }
  assert.deepEqual(hitTarget(h({ kind: 'task', agentId: 'a' }), [cli]), { to: 'chat', agentId: 'a' })
  assert.deepEqual(hitTarget(h({ kind: 'task', agentId: 'a' }), [{ id: 'x', kind: 'cli' }]), { to: 'chat', agentId: 'a' })
  assert.deepEqual(hitTarget(h({ kind: 'task' }), [cli]), { to: 'nav', page: 'settings:bots', reveal: 'task-x' }) // no Bot to open
  assert.deepEqual(hitTarget(h({ kind: 'task', agentId: 'a' }), [{ id: 'x', kind: 'shell' }]), { to: 'nav', page: 'settings:bots', reveal: 'task-x' })
})


test('the palette has a "Serving settings…" command that opens Settings > Serving', () => {
  assert.equal(SWITCH_BACKEND.label, 'Serving settings…')
  assert.equal(SWITCH_BACKEND.run, 'settings:backends')
})
