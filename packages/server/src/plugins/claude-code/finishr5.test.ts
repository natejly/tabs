import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { searchAll } from '../../search.js'
import { newRec } from './fakesdk.js'
import { noticeText, shipLine } from './runner.js'
import { codeEventText, inputLine } from './term.js'

const rig = () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return { ctx, cleanup, agentId: ctx.agents.ensureMain().id }
}
const cardsOf = (r: ReturnType<typeof rig>) => r.ctx.tx.page(r.agentId).map((e) => e.body).filter((b) => b.kind === 'task_event')

test('a coding session\'s end writes no generic "finished" task card (its own card and notice say it); the start card stays', () => {
  const r = rig()
  try {
    r.ctx.tasks.start(r.agentId, 'cli', 'Codex alpha', undefined, { handle: 'claude-code:x', watchPid: false, quietEnd: true })
    r.ctx.tasks.finishHandle('claude-code:x', 'done', 'ok', false)
    assert.equal(r.ctx.tasks.list().find((t) => t.handle === 'claude-code:x')?.status, 'done')
    assert.deepEqual(cardsOf(r).map((b) => b.kind === 'task_event' && b.event), ['started'])
    r.ctx.tasks.start(r.agentId, 'shell', 'ls', undefined, { handle: 'h2', watchPid: false })
    r.ctx.tasks.finishHandle('h2', 'done', 'ok', false)
    assert.ok(cardsOf(r).some((b) => b.kind === 'task_event' && b.event === 'finished'), 'other tasks keep theirs')
  } finally { r.cleanup() }
})

test('one finish is announced once: a carded finish keeps only the PR line and the worker\'s words', () => {
  const r = rig()
  try {
    const s = newRec(r.agentId, '/w', { title: 'Codex alpha', phase: 'ready', lastText: 'all done', result: { at: 1, commitsAhead: 0, filesChanged: 1, insertions: 1, deletions: 0, dirty: true } as never })
    const t = noticeText(r.ctx, s, 'finished its turn')
    assert.match(t, /^Last message from .* on "Codex alpha"\n/)
    assert.doesNotMatch(t, /Measured|finished "Codex alpha"/)
    assert.match(t, /--- the worker's final message \(its claim, not checked\) ---/)
    const bare = noticeText(r.ctx, newRec(r.agentId, '/w', { title: 'T', phase: 'ready', lastText: '', result: { at: 1 } as never }), 'finished its turn')
    assert.equal(bare, '') // nothing to add to the card
    assert.match(noticeText(r.ctx, newRec(r.agentId, '/w', { title: 'T', phase: 'failed', lastText: 'x' }), 'failed: boom'), /failed on "T"/) // a failure keeps its full notice
  } finally { r.cleanup() }
})

test('the owner-facing ship note is plain words', () => {
  assert.equal(shipLine({ mode: 'branch', why: 'This is an existing checkout' } as never), 'Not pushed: This is an existing checkout.')
  assert.doesNotMatch(shipLine({ mode: 'branch', why: 'x' } as never), /Ships as/)
})

test('terminal text: a tool call is its command, not raw JSON, and the ship note is not output', () => {
  assert.equal(inputLine({ command: 'echo hi > a.txt && echo done-a' }), 'echo hi > a.txt && echo done-a')
  assert.equal(inputLine({ file_path: '/a/b.ts', content: 'x' }), '/a/b.ts')
  assert.equal(inputLine({ odd: 1 }), '{"odd":1}')
  assert.match(codeEventText({ kind: 'tool_use', name: 'Bash', input: { command: 'ls' } }), /Bash\u001b\[0m ls\r\n$/)
  assert.equal(codeEventText({ kind: 'note', text: 'Not pushed: no remote.' }), '')
  assert.equal(codeEventText({ kind: 'note', text: 'Approved: Bash' }), 'Approved: Bash\n')
})

test('search finds a stopped coding session, and says what it is', async () => {
  const r = rig()
  try {
    r.ctx.tasks.start(r.agentId, 'cli', 'Codex long', undefined, { handle: 'claude-code:y', watchPid: false, cwd: '/tmp/r5-repo' })
    r.ctx.tasks.finishHandle('claude-code:y', 'cancelled', 'stopped', false)
    const hit = (await searchAll(r.ctx, 'codex')).find((h) => h.kind === 'task')
    assert.ok(hit)
    assert.match(hit!.detail ?? '', /^Coding session · stopped · .* · r5-repo$/)
  } finally { r.cleanup() }
})
