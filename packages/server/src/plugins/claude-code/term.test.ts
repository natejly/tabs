import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { TERM_CAP, TERM_PAGE, codeEventText, termAppend, termRead, termSeed, tmuxArgs } from './term.js'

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
