import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { TERM_CAP, TERM_PAGE, codeEventText, termAppend, termRead, termSeed, tmuxArgs, sendKeysArgs, termList, termRegister, termSnapshot } from './term.js'
import { CARD_HINT, claudeArgs, assertSafeArgs } from './interactive.js'
import { ttyEnv } from './runner.js'
import { childEnv } from './term.js'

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
  const args = tmuxArgs('bh1', '/tmp/repo', '/tmp/bh1.log', 'claude', ['-p', 'say hi'], 100, 40)
  assert.deepEqual(args.slice(0, 4), ['new-session', '-d', '-s', 'bh1'])
  assert.ok(args.includes('-c'))
  assert.ok(args.includes('/tmp/repo'))
  assert.deepEqual(args.slice(-6), [';', 'set-option', '-t', 'bh1', 'status', 'off'])
  const line = args[args.indexOf(';') - 1]!
  assert.match(line, /script/)
  assert.match(line, /-q/)
  assert.match(line, /-F/)
  assert.match(line, /claude/)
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
  assert.deepEqual(claudeArgs({ prompt: 'fix it', mode: 'ask' }), ['--permission-mode', 'default', '--setting-sources', 'project,local', '--strict-mcp-config', '--append-system-prompt', CARD_HINT, '--', 'fix it'])
  assert.deepEqual(claudeArgs({ prompt: 'x', mode: 'auto', model: 'sonnet', cont: true }), ['--permission-mode', 'acceptEdits', '--model', 'sonnet', '--continue', '--setting-sources', 'project,local', '--strict-mcp-config', '--append-system-prompt', CARD_HINT, '--', 'x'])
  assert.equal(claudeArgs({ prompt: 'x', mode: 'allowed' })[1], 'default')
  assert.deepEqual(claudeArgs({ prompt: 'x', mode: 'ask', settings: '/s.json' }), ['--permission-mode', 'default', '--settings', '/s.json', '--setting-sources', 'project,local', '--strict-mcp-config', '--append-system-prompt', CARD_HINT, '--', 'x'])
  for (const a of [claudeArgs({ prompt: '--dangerously-skip-permissions', mode: 'ask' })]) assert.ok(!a.slice(0, -1).some((x) => /dangerous|bypass/i.test(x))) // the prompt is after --
  assert.throws(() => assertSafeArgs(['--dangerously-skip-permissions', '--', 'x']))
  assert.throws(() => assertSafeArgs(['--permission-mode', 'bypassPermissions']))
})

test('the live Claude TUI gets a real terminal: 256 colors, UTF-8, and --resume for an attached session', () => {
  const e = ttyEnv({ PATH: '/usr/bin' })
  assert.equal(e.TERM, 'xterm-256color')
  assert.equal(e.COLORTERM, 'truecolor')
  assert.match(e.LANG ?? '', /UTF-8/)
  assert.equal(ttyEnv({ LANG: 'fr_FR.UTF-8' }).LANG, 'fr_FR.UTF-8')
  assert.equal(ttyEnv({ LANG: 'C' }).LANG, 'en_US.UTF-8')
  const a = claudeArgs({ prompt: 'hi', mode: 'auto', resume: '0a1b2c3d-4e5f-6789-abcd-ef0123456789', cont: true })
  assert.deepEqual(a.slice(2, 4), ['--resume', '0a1b2c3d-4e5f-6789-abcd-ef0123456789'])
  assert.ok(!a.includes('--continue'))
  assert.ok(!a.includes('-p'))
  assert.ok(claudeArgs({ prompt: 'hi', mode: 'ask', cont: true }).includes('--continue'))
  assert.deepEqual(sendKeysArgs('bh1', '\x1b[Z'), [['send-keys', '-t', 'bh1', 'BTab']])
})

test('spawnNodePty is a real pty: input reaches the program and it exits', async (t) => {
  const { spawnNodePty } = await import('./term.js')
  const p = spawnNodePty('/bin/sh', ['-c', 'printf hi; read x; echo got:$x'], process.cwd())
  if (!p) return t.skip('node-pty did not load')
  let out = ''
  p.stdout.on('data', (b: Buffer) => { out += b.toString() })
  const code = new Promise<number | null>((r) => p.on('close', r))
  await new Promise((r) => setTimeout(r, 200))
  p.write('yo\r')
  assert.equal(await code, 0)
  assert.match(out, /got:yo/)
})

test('scrollback of ended sessions is dropped past 20 buffers; live ones are kept', () => {
  const c = {} as Ctx
  for (let i = 0; i < 25; i++) {
    termAppend(c, `s${i}`, `out${i}`)
    termRegister(c, { id: `s${i}`, agentId: 'b', cli: 'Claude Code', title: `s${i}`, startedAt: i, live: () => i === 0 })
  }
  assert.equal(termSnapshot(c, 's0').text, 'out0', 'live session keeps its buffer')
  assert.equal(termSnapshot(c, 's1').text, '', 'oldest ended buffer dropped')
  assert.equal(termSnapshot(c, 's24').text, 'out24')
})

test('ptyEnv is scrubbed of credential-named vars', async () => {
  const { ptyEnv } = await import('./term.js')
  process.env.FAKE_PROVIDER_API_KEY = 'fake-secret'
  try {
    const e = ptyEnv()
    assert.equal(e.FAKE_PROVIDER_API_KEY, undefined)
    assert.equal(e.TERM, 'xterm-256color')
  } finally { delete process.env.FAKE_PROVIDER_API_KEY }
})

test('childEnv drops URL credentials, _SK/_DSN/_CREDENTIALS, KUBECONFIG and BOATHOUSE_* but keeps PATH/HOME/SSH_AUTH_SOCK', () => {
  const e = childEnv({ PATH: '/usr/bin', HOME: '/h', SSH_AUTH_SOCK: '/s', DATABASE_URL: 'postgres://u:p@h/db', PLAIN_URL: 'https://example.com/x', STRIPE_SK: 'z', SENTRY_DSN: 'd', GOOGLE_APPLICATION_CREDENTIALS: '/c.json', KUBECONFIG: '/k', BOATHOUSE_DATA_ROOT: '/d', BOATHOUSE_SESSION: 's1' })
  assert.deepEqual(Object.keys(e).sort(), ['BOATHOUSE_SESSION', 'HOME', 'PATH', 'PLAIN_URL', 'SSH_AUTH_SOCK'])
})
