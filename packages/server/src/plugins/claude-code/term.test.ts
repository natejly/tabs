import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { TERM_CAP, TERM_PAGE, codeEventText, termAppend, termRead, termSeed, tmuxArgs, sendKeysArgs, termList, termRegister } from './term.js'
import { claudeArgs, assertSafeArgs } from './interactive.js'

const ctx = {} as Ctx

test('term buffer caps scrollback and pages large output', () => {
  const id = 'big'
  termAppend(ctx, id, 'x'.repeat(TERM_CAP + 50_000))
  const first = termRead(ctx, id, 0)
  assert.equal(first.reset, true)
  assert.equal(first.text.length, TERM_PAGE)
  assert.equal(first.source, 'log')
  let after = first.next
  let n = first.text.length
  for (let i = 0; i < 40; i++) {
    const page = termRead(ctx, id, after)
    assert.equal(page.reset, false)
    assert.ok(page.text.length <= TERM_PAGE)
    n += page.text.length
    after = page.next
    if (!page.text) break
  }
  assert.equal(n, TERM_CAP)
  assert.equal(termRead(ctx, id, after).text, '')
})

test('a seed fills an empty session once; later bytes append', () => {
  const id = 'seed'
  termSeed(ctx, id, 'hello\n')
  termSeed(ctx, id, 'ignored\n')
  termAppend(ctx, id, 'more\n')
  const page = termRead(ctx, id, 0)
  assert.equal(page.text, 'hello\nmore\n')
  assert.equal(page.reset, false)
})

test('tmux argv runs the command under script in a detached pane', () => {
  const args = tmuxArgs('bh1', '/tmp/repo', '/tmp/bh1.log', 'cursor-agent', ['-p', 'say hi'], 100, 40)
  assert.deepEqual(args.slice(0, 4), ['new-session', '-d', '-s', 'bh1'])
  assert.ok(args.includes('-c'))
  assert.ok(args.includes('/tmp/repo'))
  const line = args.at(-1)!
  assert.match(line, /script/)
  assert.match(line, /-q/)
  assert.match(line, /-F/)
  assert.match(line, /cursor-agent/)
  assert.match(line, /say hi/)
})

test('code events become terminal text; status does not', () => {
  assert.equal(codeEventText({ kind: 'text', text: 'Hi' }), 'Hi\n')
  assert.match(codeEventText({ kind: 'tool_use', name: 'Bash', input: { command: 'ls' } }), /Bash/)
  assert.equal(codeEventText({ kind: 'status' }), '')
})

test('send-keys: text is literal, control bytes and arrows are named keys, unknown escapes are dropped', () => {
  assert.deepEqual(sendKeysArgs('bh1', 'ls -la\r'), [['send-keys', '-t', 'bh1', '-l', '--', 'ls -la'], ['send-keys', '-t', 'bh1', 'Enter']])
  assert.deepEqual(sendKeysArgs('bh1', '\x03\x1b[A\x7f'), [['send-keys', '-t', 'bh1', 'C-c', 'Up', 'BSpace']])
  assert.deepEqual(sendKeysArgs('bh1', '-rf $(x)'), [['send-keys', '-t', 'bh1', '-l', '--', '-rf $(x)']]) // never parsed as a flag or shell
  assert.deepEqual(sendKeysArgs('bh1', '\x1b[99;9q'), [])
})

test('terminal registry lists newest first per Bot', () => {
  const c = {} as Ctx
  const mk = (id: string, agentId: string, startedAt: number) => termRegister(c, { id, agentId, cli: 'Cursor', title: id, startedAt, live: () => true })
  mk('a', 'b1', 1); mk('b', 'b1', 2); mk('c', 'b2', 3)
  assert.deepEqual(termList(c, 'b1').map((e) => e.id), ['b', 'a'])
})

test('interactive claude argv: prompt positional, mode mapped, never a bypass flag', () => {
  assert.deepEqual(claudeArgs({ prompt: 'fix it', mode: 'ask' }), ['--permission-mode', 'default', '--', 'fix it'])
  assert.deepEqual(claudeArgs({ prompt: 'x', mode: 'auto', model: 'sonnet', cont: true }), ['--permission-mode', 'acceptEdits', '--model', 'sonnet', '--continue', '--', 'x'])
  assert.equal(claudeArgs({ prompt: 'x', mode: 'allowed' })[1], 'default')
  for (const a of [claudeArgs({ prompt: '--dangerously-skip-permissions', mode: 'ask' })]) assert.ok(!a.slice(0, -1).some((x) => /dangerous|bypass/i.test(x))) // the prompt is after --
  assert.throws(() => assertSafeArgs(['--dangerously-skip-permissions', '--', 'x']))
  assert.throws(() => assertSafeArgs(['--permission-mode', 'bypassPermissions']))
})
