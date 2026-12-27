import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { boundaries, buildRows, dividerOf } from '../renderer/src/plugins/claude-code/tab/model'
import { limitUntil } from '../renderer/src/plugins/claude-code/status'
import { activeMark, markAt, turnMarks } from '../renderer/src/plugins/claude-code/tab/turnMarks'

let n = 1000
const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++n, at: n * 1000, ...e }) as unknown as CodeEvent
const note = (text: string, from?: string) => ev({ kind: 'note', text, ...(from ? { from } : {}) })

test('lifecycle notes become dividers with their actions', () => {
  assert.deepEqual(dividerOf('Usage limit reached. Retry after 14:05'), { text: 'Usage limit reached', detail: 'Retry after 14:05', limit: true })
  assert.deepEqual(dividerOf('Forked from "Fix login" (session abc123) at its current commit; 4 entries.'), { text: 'Forked from conversation', detail: 'Fix login', open: 'abc123' })
  assert.equal(dividerOf('Forked into session s9 (Codex).')?.open, 's9')
  assert.deepEqual(dividerOf('Started by session "Plan"'), { text: 'Created thread', detail: 'Plan', openParent: true })
  assert.equal(dividerOf('Worktree ready: tabs/x in /tmp/wt')?.detail, 'tabs/x')
  assert.equal(dividerOf('Worktree setup · Install: done')?.text, 'Worktree setup')
  assert.deepEqual(dividerOf('Worktree setup · Install: failed (exit 1)\nnpm ERR! boom')?.setup, { state: 'failed', log: 'npm ERR! boom' })
  assert.deepEqual(dividerOf('Worktree setup · Dev: running')?.setup, { state: 'running' })
  assert.equal(dividerOf('Compaction failed: prompt too long')?.detail, 'prompt too long')
  assert.equal(dividerOf('just a note'), undefined)
})

test('Compacting folds into the compaction result with its reason', () => {
  const rows = buildRows([note('Compacting the context after 12 min idle'), note('Compacting the conversation'), note('Conversation compacted (auto): 300000 → 40000 tokens')], {})
  const d = rows.filter((r) => r.kind === 'divider') as { text: string; detail?: string }[]
  assert.equal(d.length, 1)
  assert.equal(d[0]!.text, 'Context compacted')
  assert.equal(d[0]!.detail, '300k → 40k tokens · after 12 min idle')
})

test('a failed compaction replaces the pending row', () => {
  const rows = buildRows([note('Compacting the conversation'), note('Compaction failed: nope')], {})
  assert.deepEqual(rows.filter((r) => r.kind === 'divider').map((r) => (r as { text: string }).text), ['Compaction failed'])
})

test('the usage-limit note is a row, not hidden status chatter', () => {
  assert.equal(buildRows([note('Usage limit reached. Retry after 9:00')], {}).filter((r) => r.kind === 'divider').length, 1)
  assert.equal(buildRows([note('Usage limit lifted: continuing')], {}).length, 0)
})

test('turn marks pair each owner message with the start of its reply', () => {
  const rows = buildRows([ev({ kind: 'note', text: 'Owner: first', from: 'owner' }), ev({ kind: 'text', text: 'reply one' }), ev({ kind: 'text', text: 'more' }), ev({ kind: 'note', text: 'Owner: second', from: 'owner' })], {})
  const m = turnMarks(rows)
  assert.deepEqual(m.map((x) => [x.prompt, x.reply]), [['first', 'reply one'], ['second', '']])
})

test('rail maths', () => {
  assert.equal(markAt(4, 0), 0)
  assert.equal(markAt(4, 0.99), 3)
  assert.equal(markAt(4, 5), 3)
  assert.equal(activeMark([-500, -20, 3, 200]), 2)
  assert.equal(activeMark([30, 200]), 0)
})

test('a restart is a divider: Resume shows only when the session did not go on, and it ends the background work launched before it', () => {
  assert.deepEqual(dividerOf('Interrupted by a restart: continuing where it left off'), { text: 'Interrupted by a restart', detail: 'continuing where it left off' })
  assert.deepEqual(dividerOf('Interrupted by a restart: Resume continues it'), { text: 'Interrupted by a restart', resume: true })
  assert.equal(dividerOf('Background work stopped by a restart: 2 tasks')?.detail, '2 tasks')
  const ev = (seq: number, e: object): CodeEvent => ({ seq, at: seq, ...e }) as CodeEvent
  assert.equal(boundaries([ev(1, { kind: 'note', text: 'Background work stopped by a restart: 2 tasks' })]).dead, 1)
})
test('a usage-limit wait reads as waiting without its process too', () => {
  const s = { state: 'waiting', step: 'Resumes at 17:25', live: false } as const
  assert.equal(limitUntil(s), undefined)
  assert.equal(limitUntil({ ...s, limitWait: { at: 1 } }), '17:25')
})
