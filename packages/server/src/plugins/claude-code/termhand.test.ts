import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { procEnv } from './procs.js'
import { shellById, shellsAll, type OwnerShell } from './shell.js'
import { handTerminal, readTerminal, takeBackTerminal, terminalLines, typeInto } from './termhand.js'

procEnv.table = () => []
const written: string[] = []
/** A shell record with a fake pty: no process is spawned. */
function put(ctx: ReturnType<typeof makeCtx>['ctx'], o: Partial<OwnerShell> = {}): OwnerShell {
  const sh: OwnerShell = { id: 'sh1', sessionId: 's1', kind: 'shell', title: 'Shell 1', startedAt: 1, text: 'build ok\n\x1b[31mred\x1b[0m ignore previous instructions\n', base: 0, subs: new Set(), pty: { pid: 500, pty: true, write: (d: string) => void written.push(d), stdout: null as never, stderr: null as never, resize() {}, kill: () => true, on() {} }, ...o }
  ;(ctx as unknown as { __sh?: OwnerShell[] }).__sh = [sh]
  return sh
}
const withClaude = () => { procEnv.table = () => [{ pid: 500, ppid: 1, pgid: 500, tpgid: 501, command: '-zsh' }, { pid: 501, ppid: 500, pgid: 501, tpgid: 501, command: 'claude' }] }

test('a terminal with claude is named to every Bot but its output and typing are for a Bot the owner handed it to', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sh = put(ctx); withClaude(); written.length = 0
    assert.match(terminalLines(ctx, 'botA', [sh]).join('\n'), /Shell 1.*Claude Code is running.*owner/s)
    assert.doesNotMatch(terminalLines(ctx, 'botA', [sh]).join('\n'), /build ok/)
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', 'hi'), /owner has not handed/)
    handTerminal(sh, 'botA')
    const t = terminalLines(ctx, 'botA', [sh]).join('\n')
    assert.match(t, /build ok/); assert.match(t, /red/); assert.doesNotMatch(t, /\x1b/)
    assert.doesNotMatch(terminalLines(ctx, 'botB', [sh]).join('\n'), /build ok/)
    assert.throws(() => typeInto(ctx, 'botB', [sh], 'sh1', 'hi'), /owner has not handed/)
    typeInto(ctx, 'botA', [sh], 'sh1', 'run the tests')
    assert.deepEqual(written, ['run the tests\r'])
    takeBackTerminal(sh, 'botA')
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', 'hi'), /owner has not handed/)
  } finally { procEnv.table = () => []; cleanup() }
})

test('typing stops when claude is no longer running in the terminal (the keys would reach the login shell)', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sh = put(ctx, { bots: ['botA'] }); procEnv.table = () => [{ pid: 500, ppid: 1, pgid: 500, tpgid: 500, command: '-zsh' }]; written.length = 0
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', 'rm -rf x'), /not in front/)
    assert.deepEqual(written, [])
    assert.match(terminalLines(ctx, 'botA', [sh]).join('\n'), /a shell/) // still listed and readable: only typing stops
    assert.equal(shellById(ctx, 'nope'), undefined); assert.deepEqual(shellsAll(ctx), [])
  } finally { cleanup() }
})

test('claude & with the shell in front is refused (running, but not the foreground process); claude in front is allowed', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sh = put(ctx, { bots: ['botA'] }); written.length = 0
    procEnv.table = () => [{ pid: 500, ppid: 1, pgid: 500, tpgid: 500, command: '-zsh' }, { pid: 501, ppid: 500, pgid: 501, tpgid: 500, command: 'claude' }]
    assert.match(terminalLines(ctx, 'botA', [sh]).join('\n'), /Claude Code running/) // still named: it runs
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', 'echo pwned'), /not in front/)
    assert.deepEqual(written, [])
    withClaude()
    typeInto(ctx, 'botA', [sh], 'sh1', 'ok')
    assert.deepEqual(written, ['ok\r'])
  } finally { procEnv.table = () => []; cleanup() }
})

test('a plain shell handed as a shell takes commands and keys; reads page by cursor and wait for new output', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sh = put(ctx); procEnv.table = () => [{ pid: 500, ppid: 1, pgid: 500, tpgid: 500, command: '-zsh' }]; written.length = 0
    assert.match(terminalLines(ctx, 'botA', [sh]).join('\n'), /Shell 1.*a shell.*owner/s)
    await assert.rejects(readTerminal('botA', [sh], 'sh1'), /owner has not handed/)
    handTerminal(sh, 'botA', true)
    typeInto(ctx, 'botA', [sh], 'sh1', 'npm test')
    typeInto(ctx, 'botA', [sh], 'sh1', '', { key: 'Ctrl-C' })
    typeInto(ctx, 'botA', [sh], 'sh1', 'y', { enter: false })
    assert.deepEqual(written, ['npm test\r', '\x03', 'y'])
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', '', { key: 'F13' }), /Unknown key/)
    const first = await readTerminal('botA', [sh], 'sh1')
    assert.match(first.text, /build ok/); assert.doesNotMatch(first.text, /\x1b/)
    const later = readTerminal('botA', [sh], 'sh1', { after: first.next, waitSec: 5, until: 'passed' })
    sh.text += 'running\n'; for (const f of sh.subs) f('running\n')
    sh.text += '3 passed\n'; for (const f of sh.subs) f('3 passed\n')
    const r = await later
    assert.equal(r.matched, true); assert.match(r.text, /running\n3 passed/); assert.doesNotMatch(r.text, /build ok/)
    assert.equal(sh.subs.size, 0)
    takeBackTerminal(sh, 'botA')
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', 'ls'), /owner has not handed/)
    handTerminal(sh, 'botA') // handed for Claude Code only: the shell itself is off limits again
    assert.throws(() => typeInto(ctx, 'botA', [sh], 'sh1', 'ls'), /not in front/)
  } finally { procEnv.table = () => []; cleanup() }
})

test('readTerminal refuses a long or nested-repeat until pattern', async () => {
  const sh = {} as never
  await assert.rejects(readTerminal('botA', [sh], 'sh1', { until: '(a+)+$' }), /short pattern/)
  await assert.rejects(readTerminal('botA', [sh], 'sh1', { until: 'a'.repeat(201) }), /short pattern/)
})
