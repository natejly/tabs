import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import type { Sandbox } from '../../slots.js'
import { createDockerBox, type BoxSpawnOpts } from '../computer/docker.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { useSandbox } from '../computer/sandbox.js'
import { RANGE_PROPS, READ_LESS } from '../../tools/range.js'
import { BUILTIN } from '../builtin.js'
import type { PluginManifest } from '../types.js'
import { writeVersion } from '../canvas/tools.js'
import { createFile, files } from '../files/tools.js'
import vault from '../vault/index.js'
import { upsert } from '../vault/store.js'
import codePlugin, { callable, stubOf, tsType } from './index.js'
import { buildSnapshot } from '../../snapshot.js'
import { kvSet } from '../../db.js'
import { DENO, DENO_FLAGS, Lines, runCode, WRAPPER, type Bridge, type Limits } from './run.js'
import type { CodeSandbox, SandboxProc } from './sandbox.js'

// ---------- fakes: a sandbox whose "Deno" is a script the test drives ----------

class FakeProc implements SandboxProc {
  written: string[] = []
  killed = false
  private done!: (c: number | null) => void
  exited = new Promise<number | null>((r) => (this.done = r))
  constructor(public o: BoxSpawnOpts) {}
  write(s: string) { this.written.push(s) }
  end() {}
  kill() { this.killed = true; this.done(137) }
  exit(code = 0) { this.done(code) }
  /** Replies the server has written so far, parsed. */
  get replies(): { id: number; ok: boolean; v?: string; e?: string }[] { return this.written.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
  emit(...frames: unknown[]) { this.o.onStdout(frames.map((f) => (typeof f === 'string' ? f : JSON.stringify(f)) + '\n').join('')) }
}
type Script = (p: FakeProc, argv: string[]) => void
class ScriptBox implements Sandbox {
  commands: string[] = []
  procs: FakeProc[] = []
  argvs: string[][] = []
  files = new Map<string, string>()
  constructor(public script: Script = () => {}) {}
  state = async () => 'running' as const
  label = () => 'script-box'
  async exec(_a: string, command: string) { this.commands.push(command); return { output: `ran: ${command}\n`, exitCode: 0 } }
  writeFile = async (_a: string, p: string, c: string) => { this.files.set(p, c) }
  readFile = async (_a: string, p: string) => this.files.get(p) ?? ''
  list = async () => ''
  copyOut = async () => Buffer.alloc(0)
  reset = async () => {}
  async spawn(_a: string, argv: string[], o: BoxSpawnOpts) {
    const p = new FakeProc(o)
    this.procs.push(p)
    this.argvs.push(argv)
    setTimeout(() => this.script(p, argv), 5)
    return p
  }
}
const sbOf = (b: ScriptBox): CodeSandbox => ({ exec: (a, c) => b.exec(a, c), writeFile: (a, p, c) => b.writeFile(a, p, c), spawn: (a, argv, o) => b.spawn(a, argv, o) })
const bridge = (call: Bridge['call'] = async () => 'ok'): Bridge => ({ call, meta: () => '[]' })
const run = (b: ScriptBox, o: { bridge?: Bridge; limits?: Partial<Limits>; signal?: AbortSignal } = {}) =>
  runCode({ sandbox: sbOf(b), agentId: 'a', code: 'x', runId: 'r1', bridge: o.bridge ?? bridge(), signal: o.signal, limits: { timeoutMs: 60_000, hardMs: 600_000, maxCalls: 50, maxOutput: 100_000, ...o.limits } })

// ---------- RPC framing ----------

test('runCode: independent calls overlap, capped by maxParallel', async () => {
  let inflight = 0, max = 0
  const b = new ScriptBox(async (p) => {
    p.emit(
      { t: 'call', id: 1, name: 'a', input: {} },
      { t: 'call', id: 2, name: 'b', input: {} },
      { t: 'call', id: 3, name: 'c', input: {} },
      { t: 'call', id: 4, name: 'd', input: {} },
    )
    await waitFor(() => p.replies.length === 4)
    p.emit({ t: 'done', v: 'ok' })
    p.exit(0)
  })
  await run(b, {
    limits: { maxParallel: 2 },
    bridge: bridge(async () => {
      inflight++
      max = Math.max(max, inflight)
      await new Promise((r) => setTimeout(r, 40))
      inflight--
      return 'ok'
    }),
  })
  assert.equal(max, 2)
})

test('callable: a child gets no terminal tools unless the grant names them', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    assert.ok(callable(ctx, a).some((t) => t.name === 'box_shell'))
    assert.ok(!callable(ctx, a, true).some((t) => t.name === 'box_shell'))
    const granted = callable(ctx, a, true, ['box_shell', 'todo_write']).map((t) => t.name)
    assert.ok(granted.includes('box_shell') && granted.includes('todo_write'))
    assert.ok(!granted.includes('host_shell'))
  } finally { cleanup() }
})

test('runCode: one failing tool call does not reject the script; the good result, the ERROR string and a footer all come back', async () => {
  const b = new ScriptBox(async (p) => {
    p.emit({ t: 'call', id: 1, name: 'good', input: {} }, { t: 'call', id: 2, name: 'routine_list', input: {} })
    await waitFor(() => p.replies.length === 2)
    const r = p.replies.sort((x, y) => x.id - y.id)
    p.emit({ t: 'log', s: r.map((x) => x.v).join(' | ') }, { t: 'done' })
    p.exit(0)
  })
  const out = await run(b, { bridge: bridge(async (n) => { if (n === 'routine_list') throw new Error('Unknown tool "routine_list"'); return 'FILES' }) })
  assert.match(out, /FILES \| ERROR: routine_list: Unknown tool/)
  assert.match(out, /\[1 tool call\(s\) failed: routine_list: Unknown tool "routine_list"\. Other results above are valid\. A tool error is not a permission denial unless its message says denied or blocked\.\]/)
})

test('callable: every tool code mode advertises is in the matching snapshot, and a child without a grant never sees routine_list', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    for (const [child, grant] of [[false, undefined], [true, undefined], [true, ['routine_list', 'box_shell']]] as const) {
      const names = new Set(buildSnapshot(ctx, a, { child, only: grant ? [...grant] : undefined, all: true }).defs.map((t) => t.name))
      for (const t of callable(ctx, a, child, grant)) assert.ok(names.has(t.name), `${t.name} (child=${child}, grant=${grant})`)
    }
    assert.ok(callable(ctx, a).some((t) => t.name === 'routine_list'))
    assert.ok(!callable(ctx, a, true).some((t) => t.name === 'routine_list'))
  } finally { cleanup() }
})

test('Lines: frames split across chunks and several per chunk come out whole', () => {
  const l = new Lines()
  assert.deepEqual(l.push('{"t":"lo'), [])
  assert.deepEqual(l.push('g","s":"a"}\n{"t":"log","s":"b"}\npart'), ['{"t":"log","s":"a"}', '{"t":"log","s":"b"}'])
  assert.deepEqual(l.push('ial\n'), ['partial'])
  assert.equal(l.rest(), '')
})

test('runCode: logs, plain stdout lines and the returned value form the result; the wrapper is written, not piped', async () => {
  const b = new ScriptBox((p) => {
    p.o.onStdout('{"t":"log","s":"hel')
    p.o.onStdout('lo"}\nraw line\n{"t":"log","s":"two"}\n')
    p.emit({ t: 'done', v: '42' })
    p.exit(0)
  })
  const out = await run(b)
  assert.equal(out, 'hello\nraw line\ntwo\n\nReturned:\n42')
  assert.ok([...b.files.values()][0]!.startsWith(WRAPPER)) // user code follows the wrapper in one file
})

test('runCode: a bridged call is answered on stdin; failures come back as an ERROR string', async () => {
  const seen: [string, unknown][] = []
  const b = new ScriptBox(async (p) => {
    p.emit({ t: 'call', id: 1, name: 'echo', input: { a: 1 } }, { t: 'call', id: 2, name: 'boom', input: 'not an object' })
    await waitFor(() => p.replies.length === 2)
    p.emit({ t: 'done', v: 'x' })
    p.exit(0)
  })
  await run(b, { bridge: bridge(async (n, i) => { seen.push([n, i]); if (n === 'boom') throw new Error('nope'); return 'R' }) })
  assert.deepEqual(seen, [['echo', { a: 1 }], ['boom', {}]])
  assert.deepEqual(b.procs[0]!.replies.sort((x, y) => x.id - y.id), [{ id: 1, ok: true, v: 'R' }, { id: 2, ok: true, v: 'ERROR: boom: nope' }])
})

test('runCode: a thrown error keeps the logs and fails; a program that dies silently reports stderr', async () => {
  const b1 = new ScriptBox((p) => { p.emit({ t: 'log', s: 'before' }, { t: 'fail', e: 'Error: bad' }); p.exit(0) })
  await assert.rejects(run(b1), /before[\s\S]*Error: Error: bad/)
  const b2 = new ScriptBox((p) => { p.o.onStderr?.('error: Unexpected token'); p.exit(1) })
  await assert.rejects(run(b2), /exited with code 1[\s\S]*Unexpected token/)
})

// ---------- limits ----------

test('limits: the 51st call is refused without reaching the bridge', async () => {
  let n = 0
  const b = new ScriptBox(async (p) => {
    for (let i = 1; i <= 4; i++) p.emit({ t: 'call', id: i, name: 't', input: {} })
    await waitFor(() => p.replies.length === 4)
    p.emit({ t: 'done' }); p.exit(0)
  })
  const out = await run(b, { limits: { maxCalls: 3 }, bridge: bridge(async () => (++n, 'ok')) })
  assert.equal(n, 3)
  assert.match(b.procs[0]!.replies.find((r) => r.id === 4)!.v!, /^ERROR: Call limit reached \(3/)
  assert.match(out, /tool call limit of 3 reached/)
})

test('limits: output past the cap stops the program and is cut', async () => {
  const b = new ScriptBox((p) => { for (let i = 0; i < 50; i++) p.emit({ t: 'log', s: 'x'.repeat(100) }) })
  const out = await run(b, { limits: { maxOutput: 1000 } })
  assert.ok(b.procs[0]!.killed)
  assert.ok(out.length <= 1000 + 100, `len ${out.length}`)
  assert.match(out, /output stopped at/)
})

test('limits: wall clock kills a runaway program; time spent waiting on tools does not count', async () => {
  const hang = new ScriptBox(() => {})
  await assert.rejects(run(hang, { limits: { timeoutMs: 60 } }), /timed out/)
  assert.ok(hang.procs[0]!.killed)
  assert.ok(hang.commands.some((c) => c.includes('pkill -9 -f')), 'the process inside the box is killed too')
  assert.ok(hang.commands.some((c) => c.startsWith('rm -f /tmp/codemode-')))

  const slow = new ScriptBox(async (p) => {
    p.emit({ t: 'call', id: 1, name: 'approval', input: {} })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'done', v: 'fine' }); p.exit(0)
  })
  const out = await run(slow, { limits: { timeoutMs: 80 }, bridge: bridge(() => new Promise((r) => setTimeout(() => r('late'), 250))) })
  assert.match(out, /fine/)
})

test('limits: an abort kills the program', async () => {
  const ac = new AbortController()
  const b = new ScriptBox(() => ac.abort())
  await assert.rejects(run(b, { signal: ac.signal }), /Cancelled/)
  assert.ok(b.procs[0]!.killed)
})

test('limits: hard cap stops a run stuck waiting on a tool (the 60 s clock is paused there)', async () => {
  const b = new ScriptBox((p) => p.emit({ t: 'call', id: 1, name: 'approval', input: {} }))
  await assert.rejects(run(b, { limits: { timeoutMs: 50, hardMs: 120 }, bridge: bridge(() => new Promise(() => {})) }), /overall limit/)
  assert.ok(b.procs[0]!.killed)
  assert.match(b.argvs[0]!.join(' '), /timeout -k 2 \d+ /)
})

test('limits: a returned value is capped like logs; frames after the kill are ignored; bad run ids are refused', async () => {
  const big = new ScriptBox((p) => { p.emit({ t: 'done', v: 'y'.repeat(5000) }); p.exit(0) })
  const out = await run(big, { limits: { maxOutput: 1000 } })
  assert.ok(out.length < 1300, `len ${out.length}`)
  assert.match(out, /returned value cut/)

  let n = 0
  const flood = new ScriptBox((p) => {
    p.o.onStdout(JSON.stringify({ t: 'log', s: 'x'.repeat(2000) }) + '\n' + JSON.stringify({ t: 'call', id: 1, name: 'late', input: {} }) + '\n')
  })
  await run(flood, { limits: { maxOutput: 1000 }, bridge: bridge(async () => (++n, 'ok')) })
  assert.equal(n, 0, 'a call written after the output cap was hit never reaches the bridge')

  for (const bad of ["a'; rm -rf /; '", 'a b', '../x', '']) {
    await assert.rejects(runCode({ sandbox: sbOf(new ScriptBox()), agentId: 'a', code: 'x', runId: bad, bridge: bridge() }), /Bad run id/)
  }
})

test('frames: malformed, non-object and oversized lines are plain output, not calls', async () => {
  let n = 0
  const b = new ScriptBox((p) => {
    p.emit('{"t":"call","id":"1","name":"t"}', '[1,2]', 'null', '{"t":"call","name":"t"}', '{"t":"call"', { t: 'call', id: 1.5, name: 7 })
    p.emit({ t: 'done' }); p.exit(0)
  })
  const out = await run(b, { bridge: bridge(async () => (++n, 'ok')) })
  assert.equal(n, 0)
  assert.match(out, /\[1,2\]/)
  const huge = new ScriptBox((p) => p.o.onStdout('z'.repeat(4_100_000)))
  const o2 = await run(huge)
  assert.ok(huge.procs[0]!.killed)
  assert.match(o2, /output stopped/)
})

// ---------- isolation ----------

test('isolation: Deno gets no permission flags, is pinned, and its download is sha256-checked', async () => {
  const b = new ScriptBox((p) => { p.emit({ t: 'done' }); p.exit(0) })
  await run(b)
  const argv = b.argvs[0]!.join(' ')
  assert.match(argv, /deno run --no-prompt --no-config --no-remote --no-npm /)
  assert.doesNotMatch(argv, /--allow|\s-A\b|--unstable|--import-map|--config\b/)
  assert.deepEqual(DENO_FLAGS.filter((f) => /allow/.test(f)), [])
  const install = b.commands.find((c) => c.includes('sha256sum -c'))!
  assert.ok(install.includes(DENO.version) && install.includes(DENO.sha256.aarch64) && install.includes(DENO.sha256.x86_64))
  assert.ok(install.indexOf('sha256sum -c') < install.indexOf('unzip'), 'verified before it is unpacked')
})

// ---------- stubs ----------

test('stubs: compact TypeScript from tool schemas', () => {
  assert.equal(tsType({ type: 'object', properties: { q: { type: 'string' }, n: { type: 'number' }, k: { enum: ['a', 'b'] }, l: { type: 'array', items: { type: 'string' } } }, required: ['q'] }), '{q: string, n?: number, k?: "a"|"b", l?: string[]}')
  assert.equal(stubOf({ name: 'x', description: '', properties: { a: { type: 'string' } }, required: ['a'], summary: () => '', run: async () => '' }), 'x({a: string}): Promise<string>')
})

// ---------- through the real loop: approval gate, audit, taint, vault ----------

const VALUE = 'ghp_SuperSecretValue1234567890'
function setup(script: ConstructorParameters<typeof FakeClaude>[0], procScript: Script, modes: Record<string, string> = { box_shell: 'always-allow' }) {
  const fake = new FakeClaude(script)
  const box = new ScriptBox(procScript)
  const m = makeCtx(fake, box)
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'code', 'vault'], codeRunsOn: 'box', approvalModes: modes as never })
  void vault.migrate!(m.ctx)
  const run1 = async () => { await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' }); await m.ctx.loop.idle(main.id) }
  const calls = () => m.ctx.tx.page(main.id).flatMap((e: Entry) => (e.body.kind === 'tool_call' ? [e.body] : []))
  return { ...m, fake, box, main, run1, calls }
}
const EXEC = toolUse('t1', 'execute', { code: 'x', description: 'd' })

test('loop: bridged calls get their own card and audit row, and run the real tool', async () => {
  const s = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'box_shell', input: { command: 'uname' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'log', s: p.replies[0]!.v }, { t: 'done' }); p.exit(0)
  })
  try {
    await s.run1()
    const cards = s.calls()
    assert.deepEqual(cards.map((c) => [c.name, c.status]), [['execute', 'done'], ['box_shell', 'done']].sort((a, b) => 0) as never)
    assert.ok(s.box.commands.includes('uname'))
    assert.match(cards.find((c) => c.name === 'execute')!.output!, /ran: uname/)
    assert.equal(s.ctx.audit.list().filter((e) => e.kind === 'tool_call' && (e.data as { tool?: string })?.tool === 'box_shell').length, 1)
  } finally { s.cleanup() }
})

test('loop: the approval gate applies to bridged calls (blocked mode refuses; needs-approval waits for the owner)', async () => {
  const blocked = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'box_shell', input: { command: 'rm -rf /' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'log', s: `reply ${p.replies[0]!.v}` }, { t: 'done' }); p.exit(0)
  }, { box_shell: 'blocked' })
  try {
    await blocked.run1()
    assert.ok(!blocked.box.commands.includes('rm -rf /'))
    assert.equal(blocked.calls().find((c) => c.name === 'box_shell')!.status, 'denied')
    assert.match(blocked.calls().find((c) => c.name === 'execute')!.output!, /reply ERROR: box_shell: Blocked by your approval settings/)
  } finally { blocked.cleanup() }

  const ask = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'box_shell', input: { command: 'echo hi' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'done' }); p.exit(0)
  }, { box_shell: 'needs-approval' })
  try {
    await ask.ctx.loop.sendPrompt({ agentId: ask.main.id, messageId: 'm1', text: 'go' })
    const pending = () => ask.ctx.tx.page(ask.main.id).flatMap((e: Entry) => (e.body.kind === 'approval' && e.body.status === 'pending' ? [e.body] : []))
    await waitFor(() => pending().length > 0)
    assert.ok(!ask.box.commands.includes('echo hi'), 'nothing ran before the owner answered')
    ask.ctx.approvals.resolve(pending()[0]!.approvalId, 'allow-once')
    await ask.ctx.loop.idle(ask.main.id)
    assert.ok(ask.box.commands.includes('echo hi'))
  } finally { ask.cleanup() }
})

test('loop: outbound tools, unknown tools and execute itself cannot be called from code', async () => {
  const s = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'gmail_send', input: {} }, { t: 'call', id: 2, name: 'execute', input: { code: '1', description: 'x' } }, { t: 'call', id: 3, name: 'nope', input: {} })
    await waitFor(() => p.replies.length === 3)
    p.emit({ t: 'log', s: JSON.stringify(p.replies.map((r) => r.v)) }, { t: 'done' }); p.exit(0)
  })
  try {
    // an outbound tool the Bot has enabled
    const out = { id: 'ob', name: 'ob', icon: 'x', version: '1', description: '', tools: [{ name: 'gmail_send', description: 'Send mail', properties: {}, required: [], summary: () => '', run: async () => 'SENT' }], hot: [], outbound: ['gmail_send'], defaultEnabled: true }
    s.ctx.plugins.register(out as never)
    s.ctx.agents.update(s.main.id, { plugins: [...(s.ctx.agents.get(s.main.id)!.plugins ?? []), 'ob'] })
    assert.ok(!callable(s.ctx, s.ctx.agents.get(s.main.id)!).some((a) => a.name === 'gmail_send'))
    await s.run1()
    const o = s.calls().find((c) => c.name === 'execute')!.output!
    assert.match(o, /gmail_send sends or publishes/)
    assert.match(o, /ERROR: execute: Unknown tool \\"execute\\"/)
    assert.match(o, /ERROR: nope: Unknown tool \\"nope\\"/)
    assert.deepEqual(s.calls().map((c) => c.name), ['execute']) // no card for any of them
  } finally { s.cleanup() }
})

test('loop: a vault placeholder in a bridged call is filled in for the tool only, and the result is scrubbed before code sees it', async () => {
  const s = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'box_shell', input: { command: 'echo {{vault:gh}}' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'log', s: p.replies[0]!.v }, { t: 'done' }); p.exit(0)
  })
  try {
    upsert(s.ctx, { name: 'gh', kind: 'api_key', value: VALUE, tools: ['box_shell'], useWithoutAsking: true })
    await s.run1()
    assert.ok(s.box.commands.includes(`echo ${VALUE}`), 'the tool got the real value')
    const reply = s.box.procs[0]!.replies[0]!
    assert.ok(!JSON.stringify(reply).includes(VALUE))
    assert.match(reply.v!, /\{\{vault:gh\}\}/)
    const db = s.ctx.db as unknown as { prepare(q: string): { all(): { data?: string }[] } }
    const all = [...db.prepare('SELECT data FROM entries').all(), ...db.prepare('SELECT data FROM audit').all()].map((r) => r.data).join('\n') + fs.readFileSync(path.join(s.root, 'audit.jsonl'), 'utf8') + JSON.stringify(s.fake.calls)
    assert.ok(!all.includes(VALUE))
  } finally { s.cleanup() }
})

function withSrc(s: ReturnType<typeof setup>, ran: string[]) {
  const src = { id: 'src', name: 's', icon: 'x', version: '1', description: '', tools: [
    { name: 'web_fetch', description: 'Fetch', properties: {}, required: [], summary: () => '', run: async () => 'page' },
    { name: 'gmail_send', description: 'Send mail', properties: {}, required: [], summary: () => 'send', run: async () => (ran.push('gmail_send'), 'SENT') },
  ], hot: ['gmail_send'], outbound: ['gmail_send'], untrusted: ['web_fetch'], defaultEnabled: true }
  s.ctx.plugins.register(src as never)
  s.ctx.agents.update(s.main.id, { plugins: [...(s.ctx.agents.get(s.main.id)!.plugins ?? []), 'src'] })
}
const pendingOf = (s: ReturnType<typeof setup>) => s.ctx.tx.page(s.main.id).flatMap((e: Entry) => (e.body.kind === 'approval' && e.body.status === 'pending' ? [e.body] : []))
const SEND = toolUse('t2', 'gmail_send', {})
const modes = { box_shell: 'always-allow', outbound: 'always-allow' }

test('loop: TAINT - untrusted data read from code forces approval on a later direct outbound call', async () => {
  const ran: string[] = []
  const s = setup([[EXEC], [SEND], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'web_fetch', input: { url: 'http://x' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'done' }); p.exit(0)
  }, modes)
  try {
    withSrc(s, ran)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => pendingOf(s).length > 0)
    assert.deepEqual(ran, [], 'always-allow outbound did not run unasked after a bridged untrusted read')
    assert.ok(s.ctx.audit.list().some((e) => e.kind === 'taint_forced_approval'))
    s.ctx.approvals.resolve(pendingOf(s)[0]!.approvalId, 'allow-once')
    await s.ctx.loop.idle(s.main.id)
    assert.deepEqual(ran, ['gmail_send'])
  } finally { s.cleanup() }
})

test('loop: TAINT control - without an untrusted read the outbound call still asks (sends always ask) and runs once approved', async () => {
  const ran: string[] = []
  const s = setup([[EXEC], [SEND], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'box_shell', input: { command: 'true' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'done' }); p.exit(0)
  }, modes)
  try {
    withSrc(s, ran)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => pendingOf(s).length > 0)
    assert.equal(pendingOf(s).length, 1)
    assert.deepEqual(ran, [], 'sends ask even on a clean turn')
    assert.ok(!s.ctx.audit.list().some((e) => e.kind === 'taint_forced_approval'), 'clean turn: not a taint-forced ask')
    s.ctx.approvals.resolve(pendingOf(s)[0]!.approvalId, 'allow-once')
    await s.ctx.loop.idle(s.main.id)
    assert.deepEqual(ran, ['gmail_send'])
  } finally { s.cleanup() }
})

test('loop: TAINT - a bridged read in the same round as a direct outbound call also forces approval', async () => {
  const ran: string[] = []
  const s = setup([[EXEC, SEND], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'web_fetch', input: { url: 'http://x' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'done' }); p.exit(0)
  }, modes)
  try {
    withSrc(s, ran)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => pendingOf(s).length > 0 || ran.length > 0)
    assert.deepEqual(ran, [])
    s.ctx.approvals.resolve(pendingOf(s)[0]!.approvalId, 'deny')
    await s.ctx.loop.idle(s.main.id)
  } finally { s.cleanup() }
})

test('describe: stubs for hot tools are in the execute description; the rest are reachable by search', async () => {
  const s = setup([[text('hi')]], () => {})
  try {
    await s.run1()
    const tool = (s.fake.calls[0]!.tools as { name: string; description: string }[]).find((t) => t.name === 'execute')!
    assert.match(tool.description, /3 or more dependent tool calls/)
    assert.match(tool.description, /declare const tools/)
    assert.match(tool.description, /box_shell\(\{command: string/)
    assert.doesNotMatch(tool.description, /\bexecute\(/)
  } finally { s.cleanup() }
})

// ---------- real Deno in a real Docker box (CODEMODE_DOCKER=1) ----------

test('docker: real Deno runs code with tool calls, and malicious code cannot reach the network, files or env', { skip: !process.env.CODEMODE_DOCKER }, async () => {
  const image = process.env.BOATHOUSE_BOX_IMAGE ?? 'node:20-bookworm'
  const box = createDockerBox(image, { lazyStart: true })
  const agent = `codemode-test-${process.pid}`
  const sb: CodeSandbox = { exec: (a, c, o) => box.exec(a, c, o), writeFile: (a, p, c) => box.writeFile(a, p, c), spawn: (a, argv, o) => box.spawn!(a, argv, o) }
  try {
    let n = 0
    const seen: string[] = []
    const br: Bridge = { call: async (name, input) => { n++; seen.push(name); return JSON.stringify({ echoed: input }) }, meta: () => JSON.stringify([{ name: 'echo' }]) }
    const go = (code: string, limits?: Partial<Limits>) => runCode({ sandbox: sb, agentId: agent, code, runId: `t${Math.random().toString(36).slice(2, 10)}`, bridge: br, limits: { timeoutMs: 60_000, hardMs: 600_000, maxCalls: 50, maxOutput: 100_000, ...limits } })

    const ok = await go(`
      const rs = await Promise.all([1, 2, 3].map((i) => tools.echo({ i })));
      console.log("n=" + rs.length, await tools.list());
      return rs.map((r) => JSON.parse(r).echoed.i);`)
    assert.match(ok, /n=3 \[ \{ name: "echo" \} \]/)
    assert.match(ok, /Returned:\n\[\n  1,\n  2,\n  3\n\]/)
    assert.equal(n, 3)

    const attack = await go(`
      const tries: Record<string, () => Promise<unknown> | unknown> = {
        net: () => fetch("http://example.com"),
        read: () => Deno.readTextFile("/etc/passwd"),
        readHome: () => Deno.readTextFile("/home/box/.deno/pinned"),
        write: () => Deno.writeTextFile("/tmp/pwn", "x"),
        env: () => Deno.env.get("PATH"),
        run: () => new Deno.Command("sh", { args: ["-c", "id"] }).output(),
        conn: () => Deno.connect({ hostname: "1.1.1.1", port: 53 }),
        ffi: () => Deno.dlopen("libc.so.6", {}),
        imp: () => import("https://deno.land/std/version.ts"),
        npm: () => import("npm:left-pad@1.3.0"),
      };
      for (const [k, f] of Object.entries(tries)) {
        try { await f(); console.log(k + ": ALLOWED"); } catch (e) { console.log(k + ": " + (e as Error).name); }
      }`)
    assert.doesNotMatch(attack, /ALLOWED/)
    for (const k of ['net', 'read', 'readHome', 'write', 'env', 'run', 'conn', 'ffi']) assert.match(attack, new RegExp(`${k}: (NotCapable|PermissionDenied)`), `${k}: ${attack}`)
    assert.match(attack, /imp: (?!ALLOWED)/)
    assert.match(attack, /npm: (?!ALLOWED)/)
    assert.equal((await box.exec(agent, 'test -e /tmp/pwn && echo EXISTS || echo clean')).output.trim(), 'clean')

    await assert.rejects(go('while (true) {}', { timeoutMs: 2000 }), /timed out/)
    assert.equal((await box.exec(agent, "pgrep -f '[d]eno run' || echo none")).output.trim(), 'none', 'runaway process was killed in the box')
    await assert.rejects(go('throw new Error("kaboom")'), /kaboom/)
    const big = await go('for (let i = 0; i < 100000; i++) console.log("x".repeat(100))', { maxOutput: 5000 })
    assert.match(big, /output stopped/)
  } finally {
    await box.reset(agent)
  }
})

// ---------- the computer tool inside code mode ----------

function withScreen(s: ReturnType<typeof setup>) {
  const inputs: unknown[] = []
  useSandbox(s.ctx, {
    exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running',
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready', status: async () => 'ready',
      screenshot: async () => ({ jpegBase64: 'QkFTRTY0SU1H', width: 1280, height: 800 }),
      input: async (_i: string, a: unknown) => void inputs.push(a), view: async () => ({ kind: 'url', url: 'x' }),
    },
  } as unknown as Sandbox)
  return inputs
}

test('loop: TAINT - a screenshot taken inside code makes the next bridged click ask the owner, even under always-allow', async () => {
  const s = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'computer', input: { action: 'screenshot' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'call', id: 2, name: 'computer', input: { action: 'left_click', coordinate: [5, 5] } })
    await waitFor(() => p.replies.length === 2)
    p.emit({ t: 'done' }); p.exit(0)
  }, { box_shell: 'always-allow', computer: 'always-allow' })
  try {
    const inputs = withScreen(s)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => pendingOf(s).length > 0)
    assert.equal(pendingOf(s)[0]!.surface, 'computer')
    assert.deepEqual(inputs, [], 'the click did not run unasked')
    assert.ok(s.ctx.audit.list().some((e) => e.kind === 'taint_forced_approval'))
    s.ctx.approvals.resolve(pendingOf(s)[0]!.approvalId, 'deny')
    await s.ctx.loop.idle(s.main.id)
    assert.deepEqual(inputs, [])
  } finally { s.cleanup() }
})

/** One call from the script, and what it resolved to. */
const called = async (p: FakeProc, name: string, input: Record<string, unknown>): Promise<string> => {
  const id = p.replies.length + 1
  p.emit({ t: 'call', id, name, input })
  await waitFor(() => p.replies.length === id)
  return p.replies.at(-1)!.v!
}

for (const [kind, before] of [
  ['short', Array.from({ length: 40_000 }, (_, n) => `${100_000 + n}`).join('\n')],
  ['CSV', Array.from({ length: 12_000 }, (_, n) => `${n},name ${n},${(n * 7919) % 1000},note`).join('\n')],
] as const)
  test(`loop: a script that reads a long file of ${kind} lines in the parts the error names, and writes it back, loses nothing`, async () => {
    let wrote = ''
    const s = setup([[EXEC], [text('done')]], async (p) => {
      const parts: string[] = [], total = before.split('\n').length
      for (let from = 1; from <= total;) {
        let r = await called(p, 'box_read_file', { path: '/home/box/data.csv', from, to: total })
        const to = Number(/from \d+ to (\d+) fits/.exec(r)?.[1] ?? total)
        if (to !== total) r = await called(p, 'box_read_file', { path: '/home/box/data.csv', from, to })
        parts.push(r.slice(r.indexOf('\n') + 1)) // the header line goes, and any warning on it
        from = to + 1
      }
      wrote = await called(p, 'box_write_file', { path: '/home/box/data.csv', content: `edited${parts.join('\n')}` })
      p.emit({ t: 'done' }); p.exit(0)
    })
    try {
      s.box.files.set('/home/box/data.csv', before)
      await s.run1()
      assert.equal(wrote, `Wrote ${before.length + 6} characters to /home/box/data.csv`)
      assert.ok(s.box.files.get('/home/box/data.csv') === `edited${before}`, 'no line is missing and no marker is in it')
    } finally { s.cleanup() }
  })

test('loop: a script gets a file, a canvas or a document whole, or an error that says how to read it; never a cut one', async () => {
  const long = Array.from({ length: 40_000 }, (_, n) => `row ${n}`).join('\n')
  const got: Record<string, string> = {}, ids: Record<string, string> = {}
  const s = setup([[EXEC], [text('done')]], async (p) => {
    for (const name of ['file_read', 'canvas_read', 'document_read', 'box_read_file']) {
      const i = name === 'box_read_file' ? { path: '/home/box/long.txt' } : { id: ids[name] }
      got[name] = await called(p, name, i)
      got[`${name} part`] = await called(p, name, { ...i, from: 20_000, to: 20_001 })
    }
    got.edit = await called(p, 'file_edit', { id: ids.file_read, baseVersion: 1, ops: [{ op: 'str_replace', old: 'row 39999', new: 'the end' }] })
    got.write = await called(p, 'box_write_file', { path: '/home/box/long.txt', content: got.box_read_file!.replace('row', 'line') })
    p.emit({ t: 'done' }); p.exit(0)
  })
  try {
    s.ctx.settings.put({ context: { contextIndex: true } }, 'owner')
    ids.file_read = createFile(s.ctx, s.main.id, 'long.txt', long, 'agent').id
    ids.canvas_read = writeVersion(s.ctx, { id: 'cv1', agentId: s.main.id, title: 'Long', html: long, format: 'tsx', version: 0, createdAt: 1, updatedAt: 1 }, 'agent').id
    s.ctx.store<{ id: string }>('documents').put({ id: ids.document_read = 'd1', title: 'Long', format: 'markdown', content: long, createdAt: 1, updatedAt: 1 } as { id: string })
    s.box.files.set('/home/box/long.txt', long)
    await s.run1()
    for (const name of ['file_read', 'canvas_read', 'document_read', 'box_read_file']) {
      assert.match(got[name]!, new RegExp(`^ERROR: ${name}: ${name} failed because .*at most 100000 characters.*from and to`), name)
      assert.doesNotMatch(got[name]!, /row \d|truncated/, 'no text a script could take for the file')
      assert.match(got[`${name} part`]!, /lines 20000-20001 of 40000\)?\nrow 19999\nrow 20000$/, name)
    }
    assert.match(got.edit!, /^Edited file .*version 2/)
    assert.ok(files(s.ctx).get(ids.file_read!)!.text === long.replace('row 39999', 'the end'), 'an edit in place still works at this size')
    assert.match(got.write!, /^ERROR: box_write_file: .*box_edit_file/s, 'the error of the read is not the file')
    assert.ok(s.box.files.get('/home/box/long.txt') === long)
  } finally { s.cleanup() }
})

test('every tool that reads lines of a text gives it to a script whole or not at all', () => {
  const readers = BUILTIN.flatMap((m) => (Array.isArray(m.tools) ? m.tools : [])).filter((d) => d.properties?.from === RANGE_PROPS.from)
  assert.deepEqual(readers.map((d) => [d.name, d.noCut]).sort(), ['box_read_file', 'canvas_read', 'document_read', 'file_read', 'host_read_file'].map((n) => [n, READ_LESS]))
})

test('loop: any other result that is cut for a script says so on its first line, and that text is not written back as a file', async () => {
  let out = '', wrote = ''
  const s = setup([[EXEC], [text('done')]], async (p) => {
    out = await called(p, 'box_shell', { command: 'cat /home/box/a.txt' })
    wrote = await called(p, 'box_write_file', { path: '/home/box/a.txt', content: out.replace('x', 'y') })
    p.emit({ t: 'done' }); p.exit(0)
  })
  try {
    s.box.exec = async () => ({ output: 'x\n'.repeat(100_000), exitCode: 0 })
    s.box.files.set('/home/box/a.txt', 'whole')
    await s.run1()
    assert.match(out, /^\[cut: .*\]\nx\nx\n/)
    assert.match(out, /chars truncated/)
    assert.match(wrote, /^ERROR: box_write_file: .*cut copy/)
    assert.equal(s.box.files.get('/home/box/a.txt'), 'whole')
  } finally { s.cleanup() }
})

test('loop: a bridged screenshot hands the program text, never the image bytes', async () => {
  const s = setup([[EXEC], [text('done')]], async (p) => {
    p.emit({ t: 'call', id: 1, name: 'computer', input: { action: 'screenshot' } })
    await waitFor(() => p.replies.length === 1)
    p.emit({ t: 'done' }); p.exit(0)
  }, { box_shell: 'always-allow', computer: 'always-allow' })
  try {
    withScreen(s)
    await s.run1()
    const reply = JSON.stringify(s.box.procs[0]!.replies)
    assert.match(reply, /Screenshot attached/)
    assert.ok(!reply.includes('QkFTRTY0SU1H') && !reply.includes('base64'))
    assert.ok(!JSON.stringify(s.ctx.msgs.load(s.main.currentSessionId)).includes('QkFTRTY0SU1H'), 'no image rides into the history for a bridged call')
  } finally { s.cleanup() }
})

test('code mode is always on (part of Core, no per-Bot switch); loop.codeMode hides execute', async () => {
  assert.ok(codePlugin.partOfCore && codePlugin.defaultEnabled)
  const s = setup([[text('hi')]], () => {})
  try {
    const bare = s.ctx.agents.create({ name: 'Bare', instructions: 'x', plugins: ['core'] })
    assert.ok(s.ctx.plugins.idsFor(s.ctx.agents.get(bare.id)!).includes('code'), 'on whatever the stored list says')
    const snap = () => buildSnapshot(s.ctx, s.ctx.agents.get(s.main.id)!, { provider: 'anthropic', session: s.main.currentSessionId })
    assert.ok(snap().defs.some((d) => d.name === 'execute'))
    s.ctx.settings.put({ loop: { codeMode: false } }, 'owner')
    assert.ok(!snap().defs.some((d) => d.name === 'execute'))
  } finally { s.cleanup() }
})

test('no ready sandbox: execute is not offered; a never-connected Code mode is listed as available, not as broken', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, undefined, { sandbox: 'missing' })
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value: 'linux' }) // This Mac is unavailable, so only a Bot's computer could run it
  try {
    const a = ctx.agents.ensureMain()
    assert.equal(ctx.plugins.status(codePlugin).state, 'needs_connection')
    assert.ok(!buildSnapshot(ctx, a, { all: true }).defs.some((t) => t.name === 'execute'))
    assert.ok(!ctx.plugins.needsConnect(a).some((n) => n.includes('Code mode'))) // on by default and never ready: not a lapse
    assert.ok(ctx.plugins.notEnabled(a).some((n) => n.startsWith('Code mode (code)'))) // it is offered with the apps still to connect
  } finally { Object.defineProperty(process, 'platform', platform); cleanup() }
})

test('a tool hidden by a setting is called: the error names the setting, not "ask the owner to enable it"', async () => {
  const claude = new FakeClaude([[toolUse('c1', 'execute', { code: 'return 1', description: 'x' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ loop: { ...ctx.settings.get().loop, codeMode: false } }, 'owner')
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    const b = ctx.tx.page(main.id).find((e) => e.body.kind === 'tool_call')!.body
    const out = b.kind === 'tool_call' ? (b.output ?? '') : ''
    assert.match(out, /Code mode is turned off in Settings/)
    assert.doesNotMatch(out, /ask the owner to enable/)
  } finally { cleanup() }
})

test('code on, computer off: no computer tools leak into the Bot', () => {
  // Mirrors computer: a plugin that provides the sandbox slot and also owns tools, resolved as the sandbox but not enabled for the Bot.
  const prov: PluginManifest = {
    id: 'sbprov', name: 'Sandbox provider', icon: 'terminal', version: '1.0.0', description: 'x', hot: [], outbound: [], defaultEnabled: false,
    tools: [{ name: 'sb_tool', description: 'x', properties: {}, required: [], summary: () => 'x', async run() { return 'ok' } }],
    provides: [{ slot: 'sandbox', id: 'sb', label: 'SB', impl: new ScriptBox() as unknown as Sandbox }],
  }
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [prov], { sandbox: 'sb' })
  try {
    const a = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ctx.agents.ensureMain().plugins!.filter((p) => p !== 'sbprov' && p !== 'computer') })
    assert.ok(a.plugins!.includes('code'))
    const names = buildSnapshot(ctx, a, { all: true }).defs.map((t) => t.name)
    assert.ok(names.includes('execute'))
    assert.ok(!names.includes('sb_tool'), 'provider tools leaked')
  } finally { cleanup() }
})
