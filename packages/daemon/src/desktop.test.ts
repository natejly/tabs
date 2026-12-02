import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import type { Cua } from './cua.js'
import { binaries, plan } from './desktop.js'
import { createExecutor } from './executor.js'

type F = Extract<RequestFrame, { type: 'desktop' }>
// A stub that prints its argv and the env it was given, in the pinned package's directory shape.
function stubs() {
  const dir = join(mkdtempSync(join(tmpdir(), 'dd-')), 'node_modules', 'agent-desktop', 'bin')
  mkdirSync(dir, { recursive: true })
  const bin = join(dir, 'agent-desktop-darwin-arm64')
  const helper = join(dir, 'agent-desktop-macos-helper-darwin-arm64')
  writeFileSync(bin, '#!/bin/sh\nprintf \'{"ok":true,"argv":"%s","home":"%s","secret":"%s"}\\n\' "$*" "$AGENT_DESKTOP_HOME" "${SECRET_TOKEN:-none}"\n', { mode: 0o755 })
  writeFileSync(helper, '', { mode: 0o755 })
  return { dir, bin, helper }
}
const noHelper: Cua = { available: () => false, request: async () => ({ ok: false, message: 'unused' }), info: () => undefined } // direct mode: never launches the real helper app
const frame = (s: ReturnType<typeof stubs>, o: Partial<F> = {}): F => ({ type: 'desktop', requestId: 'r1', op: 'snapshot', bin: s.bin, helper: s.helper, authorizedBy: 'standing', ...o })

test('plan builds the argv itself from a closed set', () => {
  const s = stubs()
  const argv = (o: Partial<F>) => (plan(frame(s, o)) as { argv: string[] }).argv
  assert.deepEqual(argv({ op: 'status', app: 'Mail', session: 'x' }), ['status'])
  assert.deepEqual(argv({ op: 'snapshot' }), ['snapshot', '--compact'])
  assert.deepEqual(argv({ op: 'snapshot', app: 'Mail', session: 'bot_1' }), ['snapshot', '--compact', '--app', 'Mail', '--session', 'bot_1'])
  assert.deepEqual(argv({ op: 'screenshot', app: 'Google Chrome', session: 'b' }), ['screenshot', '--app', 'Google Chrome', '--session', 'b'])
  assert.deepEqual(argv({ op: 'click', ref: '@s1:e12', session: 'b', app: 'Mail' }), ['click', '@s1:e12', '--session', 'b'])
  assert.deepEqual(argv({ op: 'type', ref: '@s1:e3', session: 'b', text: '--force' }), ['type', '@s1:e3', '--session', 'b', '--', '--force'])
  assert.deepEqual(argv({ op: 'press', keys: 'cmd+l', app: 'Safari', session: 'b' }), ['press', 'cmd+l', '--app', 'Safari', '--session', 'b'])
  assert.deepEqual(argv({ op: 'launch', app: 'Notes', session: 'b' }), ['launch', 'Notes', '--session', 'b'])
  assert.deepEqual(argv({ op: 'close-app', app: 'Notes' }), ['close-app', 'Notes'])
})

test('plan refuses malformed acts', () => {
  const s = stubs()
  const bad = (o: Partial<F>) => assert.ok('error' in plan(frame(s, o)), JSON.stringify(o))
  for (const ref of [undefined, '', 'e1', '@s1:e1; ls', '--force', '@:e1', '@s1:e']) bad({ op: 'click', ref })
  bad({ op: 'type', ref: '@s1:e1' }); bad({ op: 'type', ref: '@s1:e1', text: 'x'.repeat(10001) })
  for (const keys of [undefined, '', '-x', 'cmd l', 'a'.repeat(41)]) bad({ op: 'press', keys })
  bad({ op: 'launch' }); bad({ op: 'close-app' }); bad({ op: 'launch', app: '-x' })
})

test('plan refuses bad ops, apps, sessions and binaries', () => {
  const s = stubs()
  const bad = (o: Partial<F>) => assert.ok('error' in plan(frame(s, o)), JSON.stringify(o))
  bad({ op: 'rm' as never }); bad({ op: 'screenshot' }) // needs an app
  for (const app of ['-x', '--cdp', 'Mail; ls', '', 'a'.repeat(65), '../x']) bad({ app })
  for (const session of ['a b', '', 'x'.repeat(65), '--force', 'a/b']) bad({ session })
})

test('binaries (direct mode) pins the agent-desktop package', () => {
  const s = stubs()
  const bad = (o: Partial<F>) => assert.ok('error' in binaries(frame(s, o)), JSON.stringify(o))
  assert.ok('bin' in binaries(frame(s)))
  bad({ bin: '/bin/sh' }); bad({ helper: '/bin/sh' }); bad({ bin: join(s.dir, 'nope') }); bad({ bin: undefined })
  const other = join(mkdtempSync(join(tmpdir(), 'dd-')), 'agent-desktop-darwin-arm64') // right name, wrong directory
  writeFileSync(other, '#!/bin/sh\n', { mode: 0o755 })
  bad({ bin: other })
  const evil = join(s.dir, 'agent-desktop-darwin-x64') // a symlink to another program is judged by its real name
  symlinkSync('/bin/sh', evil)
  bad({ bin: evil })
  const split = stubs() // bin and helper from different directories
  bad({ helper: split.helper })
})

test('executor: runs the CLI without a shell, limited env, audits counts only', async () => {
  const s = stubs()
  process.env.SECRET_TOKEN = 'leak-me'
  const out: ResponseFrame[] = []
  const audit: Record<string, unknown>[] = []
  const ex = createExecutor({ journal: null, getSettings: () => ({ localToolPermission: 'ask', localRoot: '/' }), send: (f) => out.push(f), audit: (e) => audit.push(e), cua: noHelper })
  try {
    await ex.handle(frame(s, { app: 'Mail', session: 'bot_1' }))
    const r = out.at(-1) as Extract<ResponseFrame, { type: 'desktop'; ok: true }>
    assert.equal(r.type, 'desktop'); assert.equal(r.ok, true); assert.equal(r.exitCode, 0)
    const j = JSON.parse(r.stdout)
    assert.equal(j.argv, 'snapshot --compact --app Mail --session bot_1')
    assert.match(j.home, /boathouse-agent-desktop$/)
    assert.equal(j.secret, 'none', 'env is limited')
    const a = audit.find((e) => e.ev === 'desktop')!
    assert.deepEqual([a.op, a.ok, typeof a.bytes], ['snapshot', true, 'number'])
    assert.ok(!JSON.stringify(audit.filter((e) => e.ev === 'desktop')).includes('argv'))
    // a read needs no approval even on Ask; Never refuses; a bad frame is refused, not run
    out.length = 0
    await createExecutor({ journal: null, getSettings: () => ({ localToolPermission: 'never', localRoot: '/' }), send: (f) => out.push(f), cua: noHelper }).handle(frame(s, { requestId: 'r2' }))
    assert.equal(out.at(-1)!.type, 'refused')
    out.length = 0
    await ex.handle(frame(s, { requestId: 'r3', app: '-x' }))
    assert.equal(out.at(-1)!.type, 'refused')
  } finally { delete process.env.SECRET_TOKEN }
})

test('executor: a cancel frame kills a running read', async () => {
  const s = stubs()
  writeFileSync(s.bin, '#!/bin/sh\nsleep 30\n', { mode: 0o755 })
  chmodSync(s.bin, 0o755)
  const out: ResponseFrame[] = []
  const ex = createExecutor({ journal: null, getSettings: () => ({ localToolPermission: 'ask', localRoot: '/' }), send: (f) => out.push(f), cua: noHelper })
  const done = ex.handle(frame(s, { requestId: 'c1' }))
  await new Promise((r) => setTimeout(r, 300))
  await ex.handle({ type: 'cancel', requestId: 'c1' })
  await done
  assert.deepEqual(out.at(-1), { type: 'desktop', requestId: 'c1', ok: false, message: 'Cancelled', helper: { mode: 'direct' } })
})

// ---- acting ops, permission and routing ----
const exec = (cua: Cua, perm: 'always' | 'ask' | 'never', out: ResponseFrame[]) => createExecutor({ journal: null, getSettings: () => ({ localToolPermission: perm, localRoot: '/' }), send: (f) => out.push(f), cua })
const fakeCua = (calls: { argv: string[]; signal: AbortSignal }[]): Cua => ({
  available: () => true,
  request: async (argv, signal) => { calls.push({ argv, signal }); return { ok: true, exitCode: 0, stdout: '{"ok":true}' } },
  info: () => ({ mode: 'helper', version: '1', accessibility: true, screen: false }),
})

test('executor: acts go to the helper with the daemon-built argv and carry its state; no bin/helper needed', async () => {
  const calls: { argv: string[]; signal: AbortSignal }[] = []
  const out: ResponseFrame[] = []
  await exec(fakeCua(calls), 'always', out).handle({ type: 'desktop', requestId: 'a1', op: 'type', ref: '@s1:e3', text: 'hi', session: 'b', authorizedBy: 'approval' })
  assert.deepEqual(calls.map((c) => c.argv), [['type', '@s1:e3', '--session', 'b', '--', 'hi']])
  assert.deepEqual(out.at(-1), { type: 'desktop', requestId: 'a1', ok: true, exitCode: 0, stdout: '{"ok":true}', helper: { mode: 'helper', version: '1', accessibility: true, screen: false } })
})

test('executor: acts follow run-command (Ask needs approval or skip, Never refuses); reads stay read-desktop', async () => {
  const act = (authorizedBy: F['authorizedBy']): F => ({ type: 'desktop', requestId: 'x', op: 'launch', app: 'Notes', authorizedBy })
  const verdict = async (perm: 'always' | 'ask' | 'never', f: F) => { const out: ResponseFrame[] = []; await exec(fakeCua([]), perm, out).handle(f); return out.at(-1)!.type }
  assert.equal(await verdict('ask', act('standing')), 'refused')
  assert.equal(await verdict('ask', act('approval')), 'desktop')
  assert.equal(await verdict('ask', act('skip')), 'desktop')
  assert.equal(await verdict('always', act('standing')), 'desktop')
  assert.equal(await verdict('never', act('approval')), 'refused')
  const read: F = { type: 'desktop', requestId: 'y', op: 'status', authorizedBy: 'standing' }
  assert.equal(await verdict('ask', read), 'desktop')
  assert.equal(await verdict('never', read), 'refused')
})

test('executor: a bad act frame is refused and never reaches the helper', async () => {
  const calls: { argv: string[]; signal: AbortSignal }[] = []
  const out: ResponseFrame[] = []
  await exec(fakeCua(calls), 'always', out).handle({ type: 'desktop', requestId: 'b1', op: 'click', ref: '--force', authorizedBy: 'approval' })
  assert.equal(out.at(-1)!.type, 'refused'); assert.deepEqual(calls, [])
})

test('executor: a cancel aborts the helper request', async () => {
  let sig: AbortSignal | undefined
  const cua: Cua = { ...fakeCua([]), request: (_a, signal) => new Promise((r) => { sig = signal; signal.addEventListener('abort', () => r({ ok: false, message: 'Cancelled' })) }) }
  const out: ResponseFrame[] = []
  const ex = exec(cua, 'always', out)
  const done = ex.handle({ type: 'desktop', requestId: 'k1', op: 'launch', app: 'Notes', authorizedBy: 'approval' })
  await new Promise((r) => setTimeout(r, 50))
  await ex.handle({ type: 'cancel', requestId: 'k1' })
  await done
  assert.equal(sig?.aborted, true)
  assert.equal((out.at(-1) as { message: string }).message, 'Cancelled')
})

test('routing: packaged without the helper refuses; dev without it falls back to direct exec (acts included)', async () => {
  const s = stubs()
  const out: ResponseFrame[] = []
  process.env.BOATHOUSE_RESOURCES = '/nonexistent'
  try {
    await exec(noHelper, 'always', out).handle(frame(s))
    assert.match((out.at(-1) as { message: string }).message, /missing from this app/)
  } finally { delete process.env.BOATHOUSE_RESOURCES }
  out.length = 0
  await exec(noHelper, 'always', out).handle(frame(s, { op: 'launch', app: 'Notes', session: 'b', authorizedBy: 'approval' }))
  const r = out.at(-1) as Extract<ResponseFrame, { type: 'desktop'; ok: true }>
  assert.equal(JSON.parse(r.stdout).argv, 'launch Notes --session b')
  assert.deepEqual(r.helper, { mode: 'direct' })
  out.length = 0
  await exec(noHelper, 'always', out).handle({ type: 'desktop', requestId: 'n', op: 'status', authorizedBy: 'standing' }) // no bin, no helper, not packaged
  assert.equal(out.at(-1)!.type, 'desktop'); assert.equal((out.at(-1) as { ok: boolean }).ok, false)
})
