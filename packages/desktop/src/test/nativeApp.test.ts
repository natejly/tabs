import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeOpen, resumeCommand } from '../renderer/src/plugins/claude-code/nativeApp'

const s = { cwd: "/w/it's", state: 'idle' as const, live: false, sdkSessionId: 'abc' }
test('Claude Code and Codex sessions on this computer open in their own app; other engines have none', () => {
  assert.deepEqual(nativeOpen(s, true), { engine: 'claude-code', app: 'Claude' })
  assert.deepEqual(nativeOpen({ ...s, engine: 'codex' }, true), { engine: 'codex', app: 'Codex' })
  assert.equal(nativeOpen({ ...s, engine: 'cursor' }, true), undefined)
})
test('it says why a session cannot be opened', () => {
  assert.match(nativeOpen({ ...s, sdkSessionId: undefined }, true)!.why!, /Send a message first/)
  assert.match(nativeOpen({ ...s, machineLabel: 'Desk' }, false)!.why!, /on Desk\. Open it in Claude there/)
  assert.match(nativeOpen({ ...s, profile: { id: 'p', name: 'Work' } }, true)!.why!, /account "Work"/)
})
test('the terminal command quotes the folder, and is not offered where it would not find the session', () => {
  assert.equal(resumeCommand(s), `cd '/w/it'\\''s' && claude --resume abc`)
  assert.equal(resumeCommand({ ...s, engine: 'codex' }), `cd '/w/it'\\''s' && codex resume abc`)
  assert.equal(resumeCommand({ ...s, profile: { id: 'p', name: 'Work' } }), undefined)
  assert.equal(resumeCommand({ ...s, engine: 'cursor' }), undefined)
})
