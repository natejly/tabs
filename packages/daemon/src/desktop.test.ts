import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { plan } from './desktop.js'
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
const frame = (s: ReturnType<typeof stubs>, o: Partial<F> = {}): F => ({ type: 'desktop', requestId: 'r1', op: 'snapshot', bin: s.bin, helper: s.helper, authorizedBy: 'standing', ...o })

test('plan builds the argv itself from a closed set', () => {
  const s = stubs()
  const argv = (o: Partial<F>) => (plan(frame(s, o)) as { argv: string[] }).argv
  assert.deepEqual(argv({ op: 'status', app: 'Mail', session: 'x' }), ['status'])
  assert.deepEqual(argv({ op: 'snapshot' }), ['snapshot', '--compact'])
  assert.deepEqual(argv({ op: 'snapshot', app: 'Mail', session: 'bot_1' }), ['snapshot', '--compact', '--app', 'Mail', '--session', 'bot_1'])
  assert.deepEqual(argv({ op: 'screenshot', app: 'Google Chrome', session: 'b' }), ['screenshot', '--app', 'Google Chrome', '--session', 'b'])
})

test('plan refuses bad ops, apps, sessions and binaries', () => {
  const s = stubs()
  const bad = (o: Partial<F>) => assert.ok('error' in plan(frame(s, o)), JSON.stringify(o))
  bad({ op: 'click' as never }); bad({ op: 'screenshot' }) // needs an app
  for (const app of ['-x', '--cdp', 'Mail; ls', '', 'a'.repeat(65), '../x']) bad({ app })
  for (const session of ['a b', '', 'x'.repeat(65), '--force', 'a/b']) bad({ session })
  bad({ bin: '/bin/sh' }); bad({ helper: '/bin/sh' }); bad({ bin: join(s.dir, 'nope') })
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
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'ask', localRoot: '/' }), send: (f) => out.push(f), audit: (e) => audit.push(e) })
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
    await createExecutor({ getSettings: () => ({ localToolPermission: 'never', localRoot: '/' }), send: (f) => out.push(f) }).handle(frame(s, { requestId: 'r2' }))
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
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'ask', localRoot: '/' }), send: (f) => out.push(f) })
  const done = ex.handle(frame(s, { requestId: 'c1' }))
  await new Promise((r) => setTimeout(r, 300))
  await ex.handle({ type: 'cancel', requestId: 'c1' })
  await done
  assert.deepEqual(out.at(-1), { type: 'desktop', requestId: 'c1', ok: false, message: 'Cancelled' })
})
