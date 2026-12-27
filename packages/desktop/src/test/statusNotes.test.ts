// System status (restart, crash, failure, offline wait, a restart's relay) is a notice and a notification, never a chat row.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE_NOTE_KINDS, codeNoteAllowed, codeNoteText, type CodeEvent } from '@boathouse/protocol'
import { validCodeNote } from '../main/logic'
import { isStatusNote } from '../renderer/src/plugins/claude-code/tab/clean'
import { buildRows } from '../renderer/src/plugins/claude-code/tab/model'

const note = (seq: number, text: string, from?: 'owner' | 'bot' | 'system'): CodeEvent => ({ kind: 'note', seq, ts: seq, text, ...(from ? { from } : {}) }) as unknown as CodeEvent

const LEGACY = [
  'Process ended: restarting (3/3). Failed to spawn Claude Code process: sliger-ubuntu is offline or not responding',
  'Crashed 3 times in 5 minutes; not restarting again',
  'Failed: Failed to spawn Claude Code process: sliger-ubuntu is offline or not responding',
  'Provider error: retrying in 2s (1/5). overloaded',
  'Usage limit reached. Resumes at 15:00',
  'Server restarted; Resume continues it',
  '2 queued messages not delivered: the session ended first ("a", "b")',
]

test('old logs: the status rows the owner pasted no longer render as chat', () => {
  const evs = [...LEGACY.map((t, i) => note(i + 1, t)), note(20, 'Relay: Tabs restarted while you were working. cd into /home/nate/Thesis and continue where you left off.', 'system')]
  assert.deepEqual(buildRows(evs), [])
  for (const e of evs) assert.equal(isStatusNote(e), true)
})

test('what a session waits on is the row above the message box, never a transcript line too', () => {
  assert.deepEqual(buildRows([note(1, 'Waiting on 1 background task'), note(2, 'Waiting on 11 background tasks')]), [])
  assert.deepEqual(buildRows([note(3, 'Bot: Waiting on 2 background tasks', 'bot'), note(4, 'Waiting on 2 background tasks to finish the report')]).map((r) => r.kind), ['bot', 'note']) // only the server's own line
})

test('genuine conversation and activity notes stay as rows', () => {
  const evs = [
    note(1, 'Owner: Failed: please explain why the test fails', 'owner'), // an owner message that happens to contain the word
    note(2, 'Bot: Process ended: restarting is what the log said', 'bot'),
    note(3, 'Approved: Bash'),
    note(4, 'Relay: The task finished and this is its result', 'system'), // a helper's result for its parent is not restart chatter
    note(5, 'Conversation compacted (auto): 180000 → 20000 tokens'),
  ]
  assert.deepEqual(buildRows(evs).map((r) => r.kind), ['owner', 'bot', 'note', 'note', 'divider']) // a compaction is a divider row (P42)
})

test('notification kinds: fixed words, silent in "needs" mode, and the lock-screen check accepts them', () => {
  assert.ok(CODE_NOTE_KINDS.includes('offline') && CODE_NOTE_KINDS.includes('restarting'))
  assert.equal(codeNoteText('offline', undefined, 'Thesis'), 'Waiting for its computer to come back: Thesis')
  assert.equal(codeNoteText('restarting', undefined, ''), 'Restarting')
  for (const k of ['offline', 'restarting'] as const) {
    assert.equal(codeNoteAllowed('all', k), true)
    assert.equal(codeNoteAllowed('needs', k), false)
    assert.equal(codeNoteAllowed('off', k), false)
    const n = { sessionId: 's1', agentId: 'a1', kind: k, title: 'Thesis', text: codeNoteText(k, undefined, 'Thesis') }
    assert.deepEqual(validCodeNote(n), n)
  }
})
