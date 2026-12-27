import assert from 'node:assert/strict'
import { test } from 'node:test'
import { turnOutcome, wroteBy, type CallRec } from './outcome.js'

const call = (name: string, over: Partial<CallRec> = {}): CallRec => ({ name, input: {}, output: '', isError: false, status: 'done', wrote: false, ...over })
const run = (reason: string, calls: CallRec[], finalText = 'All set.', hints: Parameters<typeof turnOutcome>[0]['hints'] = []) => turnOutcome({ reason, calls, finalText, hints })

test('plain chat (no tool call) gets no outcome', () => assert.equal(run('text', []).outcome, undefined))
test('read-only tools and a normal end is done', () => assert.deepEqual(run('text', [call('web_fetch'), call('file_read')]), { outcome: 'done', reasons: [] }))
test('a verified write is done', () => {
  const calls = [call('file_create', { input: { path: 'a.md' }, wrote: true }), call('file_read', { input: { path: 'a.md' } })]
  assert.equal(run('text', calls).outcome, 'done')
})
test('an unverified write is unverified', () => assert.deepEqual(run('text', [call('file_create', { wrote: true })]), { outcome: 'unverified', reasons: ['unverified_write'] }))
test('a plugin verdict backs a write', () => assert.equal(run('text', [call('file_create', { wrote: true })], 'ok', [{ verified: true }]).outcome, 'done'))
test('a passing test run backs a write', () => {
  const calls = [call('file_edit', { wrote: true }), call('box_shell', { input: { command: 'pnpm test' }, output: 'all pass' })]
  assert.equal(run('text', calls).outcome, 'done')
})

const sh = (command: string, output = '', over: Partial<CallRec> = {}) => call('box_shell', { input: { command }, output, wrote: wroteBy('box_shell', 'box_shell', { command }), ...over })
test('a check before the last write does not back it', () => {
  assert.equal(run('text', [sh('pnpm test', 'ok', { exit: 0 }), call('file_edit', { wrote: true })]).outcome, 'unverified')
  assert.equal(run('text', [call('file_edit', { wrote: true }), sh('pnpm test', '', { exit: 0 }), sh('echo x > a.ts')]).outcome, 'unverified')
  assert.equal(run('text', [sh('pnpm build', '', { exit: 0 }), sh('rm a.ts')]).outcome, 'unverified')
})
test('the exit code decides a check, not the words', () => {
  const after = (c: CallRec) => run('text', [call('file_edit', { wrote: true }), c]).outcome
  assert.equal(after(sh('pnpm test', '3 passed, 1 failed\n[exit code: 1]')), 'unverified')
  assert.equal(after(sh('pnpm test', 'output cut before the footer: ok', { exit: 1 })), 'unverified')
  assert.equal(after(sh('pnpm test', 'ok\n[exit code: unknown]')), 'unverified')
  assert.equal(after(sh('pnpm typecheck', '\n[exit code: 0]')), 'done')
  assert.equal(after(sh('pnpm test | tail -3', '# pass 3\n# fail 1\n[exit code: 0]')), 'unverified') // the pipe's code is tail's
})

for (const reason of ['round_limit', 'loop_detected', 'max_tokens', 'error', 'aborted', 'refusal'])
  test(`ended on ${reason} is partial`, () => assert.deepEqual(run(reason, [call('web_fetch')]), { outcome: 'partial', reasons: [reason] }))

test('denials_stop is blocked', () => assert.equal(run('denials_stop', [call('host_write_file', { status: 'denied', isError: true })]).outcome, 'blocked'))
test('a denied call never retried is blocked even when the turn ends normally', () => assert.deepEqual(run('text', [call('host_write_file', { status: 'denied' })]), { outcome: 'blocked', reasons: ['denied:host_write_file'] }))
test('an expired approval never retried is blocked (its status is cancelled)', () => assert.deepEqual(run('text', [call('box_shell', { status: 'cancelled', expired: true })]), { outcome: 'blocked', reasons: ['expired:box_shell'] }))
test('a denied call retried and done is not blocked', () => assert.equal(run('text', [call('host_write_file', { status: 'denied' }), call('host_write_file', { wrote: true }), call('host_read_file')]).outcome, 'unverified'))
test('a failed call never followed by success is partial', () => assert.deepEqual(run('text', [call('web_fetch', { status: 'error', isError: true })]), { outcome: 'partial', reasons: ['failed:web_fetch'] }))
test('a failed call followed by a success of the same tool is fine', () => assert.equal(run('text', [call('web_fetch', { status: 'error', isError: true }), call('web_fetch')]).outcome, 'done'))
test('a cancelled call is not a failure', () => assert.equal(run('text', [call('web_fetch', { status: 'cancelled' })]).outcome, 'done'))
test('plugin partial hint (unfinished todos)', () => assert.deepEqual(run('text', [call('todo_write')], 'ok', [{ partial: ['todos'] }]), { outcome: 'partial', reasons: ['todos'] }))
test('plugin partial hint with a trailing question is blocked', () => assert.equal(run('text', [call('todo_write')], 'Which one should I keep?', [{ partial: ['todos'] }]).outcome, 'blocked'))
test('a trailing question with nothing outstanding is just done', () => assert.equal(run('text', [call('web_fetch')], 'Want me to dig further?').outcome, 'done'))
test('blocked beats partial, partial beats unverified', () => {
  assert.equal(run('denials_stop', [call('x', { wrote: true })]).outcome, 'blocked')
  assert.equal(run('round_limit', [call('x', { wrote: true })]).outcome, 'partial')
})
