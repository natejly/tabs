import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chordsForMain, conflicts, effective, rebind, REBINDABLE } from '../shared/keybindings'
import { codeKey } from '../renderer/src/plugins/claude-code/tab/keys'

const k = (o: Partial<Parameters<typeof codeKey>[0]>) => ({ key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null as EventTarget | null, ...o })

test('coding keys are rebindable commands: listed, moved, unassigned and limited by a condition', () => {
  for (const id of ['code:dock', 'code:diff', 'code:nextthread', 'code:retitle', 'code:unread']) assert.ok(REBINDABLE.includes(id), id)
  const moved = rebind([], 'code:dock', 'Mod+Shift+Y')
  assert.equal(codeKey(k({ ctrlKey: true, shiftKey: true, key: 'Y', code: 'KeyY' }), false, moved), 'dock')
  assert.equal(codeKey(k({ ctrlKey: true, key: 'j', code: 'KeyJ' }), false, moved), null, 'the old key is free')
  assert.equal(codeKey(k({ ctrlKey: true, key: 'j', code: 'KeyJ' }), false, rebind([], 'code:dock', null)), null)
  assert.equal(codeKey(k({ ctrlKey: true, key: 'j', code: 'KeyJ' }), false, rebind([], 'code:dock', 'Mod+J', 'terminal')), null, 'its condition does not hold')
})

test('coding keys never become app chords, and their shipped overlap with app keys is not flagged', () => {
  assert.equal(Object.keys(chordsForMain([])).some((id) => id.startsWith('code:')), false)
  assert.equal(conflicts([]).some((c) => c.commands.some((id) => id.startsWith('code:'))), false)
  assert.ok(conflicts(rebind([], 'code:dock', 'Mod+K')).some((c) => c.commands.includes('code:dock')), 'the owner\'s own clash is')
  assert.equal(effective([])['code:dock']!.key, 'Mod+J')
})
