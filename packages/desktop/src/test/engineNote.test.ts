import assert from 'node:assert/strict'
import test from 'node:test'
import { isEngineNote } from '../renderer/src/plugins/claude-code/tab/clean'

const note = (text: string) => ({ kind: 'note', text })

test('unknown Claude Code system messages are engine plumbing', () => {
  assert.equal(isEngineNote(note('Claude Code system/dev_intent: {"kind":"ios_app","trigger":"project_scan","written_at":"2026-11-30"}')), true)
  assert.equal(isEngineNote(note('Claude Code rate_limit_event: {"x":1}')), true)
})

test('notices with real wording stay: compaction, retries, denials, rate limits, hooks, sign-in, errors', () => {
  for (const t of [
    'Conversation compacted (auto): 90000 → 12000 tokens',
    'Compaction failed: boom',
    'API retry 1/5 after HTTP 529; next try in 4s',
    'Claude Code denied Bash (policy)',
    'Claude Code: heads up',
    'Claude Code sign-in: expired',
    'Claude Code could not save the session transcript: disk full',
    'Claude usage limit reached (five hour)',
    'Hook x (PreToolUse) error: nope',
    'Task started: build',
  ]) assert.equal(isEngineNote(note(t)), false, t)
})

test('only notes are filtered', () => {
  assert.equal(isEngineNote({ kind: 'text', text: 'Claude Code system/x: {}' }), false)
})
