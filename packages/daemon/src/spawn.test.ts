import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { test, type TestContext } from 'node:test'
import { SPAWN_GAP, SPAWN_UNKNOWN, SPAWN_WINDOW, type RequestFrame, type ResponseFrame } from '@tabs/protocol'
import { ptyModule, type PtyLike } from './pty.js'
import { createExecutor, HALTED, type DaemonSettings } from './executor.js'
import { createSpawnRegistry } from './spawnreg.js'
import { createSupervisorHost, SOCK_MAX, supervisionAvailable, type SupervisorHost } from './supervisor.js'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'spawn-home-')))
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'spawn-cwd-')))
const base: DaemonSettings = { localToolPermission: 'always', localRoot: cwd }

function rig(settings: Partial<DaemonSettings> = {}) {
  const frames: ResponseFrame[] = []
  const s = { ...base, ...settings }
  const ex = createExecutor({ getSettings: () => s, send: (f) => frames.push(f), undoRoot: join(home, 'undo'), deny: { home, dataRoot: join(home, '.boathouse') } })
  const out = (id: string, stream: 'stdout' | 'stderr' = 'stdout') => frames.flatMap((f) => (f.type === 'client' && f.requestId === id && f.stream === stream ? [f.chunk] : [])).join('')
  const exit = (id: string) => frames.find((f) => f.type === 'control' && f.requestId === id && f.event === 'exit') as Extract<ResponseFrame, { type: 'control' }> | undefined
  const until = async (fn: () => unknown, ms = 5000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)) } }
  const spawnF = (requestId: string, args: string[], extra: Partial<Extract<RequestFrame, { type: 'spawn' }>> = {}): RequestFrame => ({ type: 'spawn', requestId, command: process.execPath, args, cwd, env: { PATH: process.env.PATH ?? '' }, authorizedBy: 'approval', ...extra })
  const ctl = (spawnId: string, c: Partial<Extract<RequestFrame, { type: 'spawn_ctl' }>> & { op: Extract<RequestFrame, { type: 'spawn_ctl' }>['op'] }) => ex.handle({ type: 'spawn_ctl', requestId: `c${Math.random()}`, spawnId, ...c })
  return { frames, ex, out, exit, until, spawnF, ctl }
}
const require_ps = (pid: number): string => execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim()
const refusal = (frames: ResponseFrame[], id: string) => (frames.find((f) => f.type === 'refused' && f.requestId === id) as { reason: string } | undefined)?.reason

test('spawn: stdout, stderr, exit code, started carries pid', async () => {
  const r = rig()
  await r.ex.handle(r.spawnF('a', ['-e', 'console.log("héllo"); console.error("bad"); process.exit(3)']))
  assert.equal(r.out('a'), 'héllo\n')
  assert.equal(r.out('a', 'stderr'), 'bad\n')
  assert.equal(r.exit('a')?.exitCode, 3)
  const st = r.frames.find((f) => f.type === 'control' && f.event === 'started') as { pid?: number; command?: string }
  assert.ok(st.pid && st.command)
})

test('spawn: stdin round trip through cat with drain acks and eof', async () => {
  const r = rig()
  const p = r.ex.handle(r.spawnF('b', ['-e', 'process.stdin.pipe(process.stdout)']))
  await r.until(() => r.frames.some((f) => f.type === 'control' && f.event === 'started'))
  await r.ctl('b', { op: 'stdin', data: 'one\n' })
  await r.ctl('b', { op: 'stdin', data: 'twö\n' })
  await r.until(() => r.out('b') === 'one\ntwö\n')
  const drains = r.frames.filter((f) => f.type === 'control' && f.event === 'drain')
  assert.equal(drains.length, 2)
  assert.equal((drains[1] as { bytes: number }).bytes, Buffer.byteLength('twö\n'))
  assert.equal(r.ex.inflight, 1) // a live spawn keeps the daemon alive
  await r.ctl('b', { op: 'eof' })
  await p
  assert.equal(r.exit('b')?.exitCode, 0)
  assert.equal(r.ex.inflight, 0)
})

test('spawn: kill ends a stubborn process', async () => {
  const r = rig()
  const p = r.ex.handle(r.spawnF('k', ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000);console.log("up")']))
  await r.until(() => r.out('k') === 'up\n')
  await r.ctl('k', { op: 'kill' })
  await p
  assert.equal(r.exit('k')?.signal, 'SIGKILL') // SIGTERM ignored, grace then KILL
})

test('spawn: cancel frame kills it; ctl for an unknown spawn is ignored', async () => {
  const r = rig()
  const p = r.ex.handle(r.spawnF('c', ['-e', 'setInterval(()=>{},1000)']))
  await r.until(() => r.frames.some((f) => f.type === 'control' && f.event === 'started'))
  await r.ctl('nope', { op: 'kill' })
  await r.ex.handle({ type: 'cancel', requestId: 'c' })
  await p
  assert.equal(r.exit('c')?.signal, 'SIGKILL')
})

test('spawn: refusals (unknown command, missing cwd, pty, denied cwd, bad cwd)', async () => {
  const r = rig()
  await r.ex.handle(r.spawnF('u', [], { command: 'definitely-not-installed-xyz' }))
  assert.match(refusal(r.frames, 'u')!, /not installed/)
  await r.ex.handle(r.spawnF('m', [], { cwd: join(cwd, 'missing') }))
  assert.match(refusal(r.frames, 'm')!, /Folder not found/)
  await r.ex.handle(r.spawnF('p', [], { pty: { cols: 1, rows: 24 } }))
  assert.match(refusal(r.frames, 'p')!, /terminal size/)
  await r.ex.handle(r.spawnF('r', [], { cwd: 'relative' }))
  assert.match(refusal(r.frames, 'r')!, /Bad spawn/)
  const denied = join(home, '.ssh'); (await import('node:fs')).mkdirSync(denied, { recursive: true })
  await r.ex.handle(r.spawnF('d', [], { cwd: denied }))
  assert.match(refusal(r.frames, 'd')!, /never touches/)
})

test('spawn: permission gate = run-command (never, ask without approval, halted)', async () => {
  const never = rig({ localToolPermission: 'never' })
  await never.ex.handle(never.spawnF('n', ['-e', '0']))
  assert.match(refusal(never.frames, 'n')!, /Never/)
  const ask = rig({ localToolPermission: 'ask' })
  await ask.ex.handle(ask.spawnF('s', ['-e', '0'], { authorizedBy: 'standing' }))
  assert.match(refusal(ask.frames, 's')!, /Ask every time/)
  await ask.ex.handle(ask.spawnF('t', ['-e', '0'], { authorizedBy: 'approval' }))
  assert.equal(ask.exit('t')?.exitCode, 0)
  const halted = rig({ halted: true })
  await halted.ex.handle(halted.spawnF('h', ['-e', '0']))
  assert.equal(refusal(halted.frames, 'h'), HALTED)
})

test('spawn: output backpressure pauses past the window and resumes on ack', async () => {
  const r = rig()
  const total = SPAWN_WINDOW * 3
  const p = r.ex.handle(r.spawnF('w', ['-e', `const b="x".repeat(65536);let n=0;const t=${total};(function w(){while(n<t){n+=b.length;if(!process.stdout.write(b)){process.stdout.once("drain",w);return}}process.stdout.write("END")})()`]))
  const got = () => r.out('w').length
  await r.until(() => got() > SPAWN_WINDOW)
  await new Promise((res) => setTimeout(res, 300))
  const stalled = got()
  assert.ok(stalled < total, 'paused before the end')
  await new Promise((res) => setTimeout(res, 200))
  assert.equal(got(), stalled, 'no more output while unacked')
  const ack = async () => { let acked = 0; while (!r.exit('w')) { const n = got(); if (n > acked) { await r.ctl('w', { op: 'ack', bytes: n - acked }); acked = n } await new Promise((res) => setTimeout(res, 20)) } }
  await ack()
  await p
  assert.ok(r.out('w').endsWith('END'))
  assert.equal(r.out('w').length, total + 3)
})

/** node-pty stand-in: records what the daemon does to it. */
function fakePty() {
  const log: string[] = []
  let data: (d: string) => void = () => {}
  let exit: (e: { exitCode: number; signal?: number }) => void = () => {}
  const p: PtyLike = {
    pid: 4242, onData: (cb) => { data = cb }, onExit: (cb) => { exit = cb },
    write: (d) => { log.push(`w:${d}`); data(`echo:${d}`) }, resize: (c, r) => { log.push(`r:${c}x${r}`) }, kill: (sg) => { log.push(`k:${sg}`); exit({ exitCode: 0, signal: 15 }) }, pause: () => {}, resume: () => {},
  }
  let opts: Record<string, unknown> = {}
  ptyModule.set({ spawn: (cmd, args, o) => { log.push(`spawn:${cmd} ${args.join(' ')}`); opts = o; return p } })
  return { log, emit: (d: string) => data(d), exit: (code: number) => exit({ exitCode: code }), opts: () => opts }
}

test('pty spawn: output, input, resize, exit through a fake node-pty', async () => {
  const f = fakePty()
  try {
    const r = rig()
    const p = r.ex.handle(r.spawnF('t1', ['-l'], { command: process.execPath, pty: { cols: 100, rows: 30 }, env: { PATH: process.env.PATH ?? '' } }))
    await r.until(() => r.frames.some((x) => x.type === 'control' && x.event === 'started'))
    assert.match(f.log[0]!, /^spawn:.*node -l$/)
    assert.deepEqual([f.opts().cols, f.opts().rows, f.opts().cwd], [100, 30, cwd])
    assert.equal((f.opts().env as Record<string, string>).TERM, 'xterm-256color')
    f.emit('hello \x1b[1mworld\x1b[0m\r\n')
    await r.ctl('t1', { op: 'stdin', data: 'ls\r' })
    await r.ctl('t1', { op: 'resize', cols: 120, rows: 40 })
    await r.ctl('t1', { op: 'resize', cols: 1, rows: 9999 }) // ignored
    await r.until(() => r.out('t1').includes('echo:ls\r'))
    assert.ok(r.out('t1').startsWith('hello \x1b[1mworld\x1b[0m\r\n'))
    assert.deepEqual(f.log.slice(1), ['w:ls\r', 'r:120x40'])
    assert.equal(r.frames.filter((x) => x.type === 'control' && x.event === 'drain').length, 1)
    f.exit(7)
    await p
    assert.equal(r.exit('t1')?.exitCode, 7)
    assert.equal(r.ex.inflight, 0)
  } finally { ptyModule.set(undefined) }
})

test('pty spawn: kill reaches the pty', async () => {
  const f = fakePty()
  try {
    const r = rig()
    const p = r.ex.handle(r.spawnF('t2', [], { pty: { cols: 80, rows: 24 } }))
    await r.until(() => r.frames.some((x) => x.type === 'control' && x.event === 'started'))
    await r.ctl('t2', { op: 'kill' })
    await p
    assert.ok(f.log.some((l) => l.startsWith('k:')))
  } finally { ptyModule.set(undefined) }
})

test('pty spawn without node-pty falls back to script(1), a real pty (echo, no escapes lost)', { skip: process.platform !== 'linux' || !existsSync('/usr/bin/script') }, async () => {
  ptyModule.set(null)
  try {
    const r = rig()
    const p = r.ex.handle(r.spawnF('t3', ['-c', 'tty; read x; echo got:$x'], { command: '/bin/sh', pty: { cols: 90, rows: 20 } }))
    await r.until(() => r.frames.some((x) => x.type === 'control' && x.event === 'started'))
    await r.until(() => r.out('t3').includes('script(1)'))
    await r.until(() => /\/dev\/(tty|pts)/.test(r.out('t3'))) // stdin is a terminal now
    await r.ctl('t3', { op: 'stdin', data: 'abc\r' })
    await p
    assert.match(r.out('t3'), /got:abc/)
    assert.equal(r.exit('t3')?.exitCode, 0)
  } finally { ptyModule.set(undefined) }
})

test('login shell name resolves on the daemon, never a path from the server', async () => {
  const { resolveCommand } = await import('./spawn.js')
  assert.match((await resolveCommand('$SHELL'))!, /^\/.*sh$/)
})

test('a login shell stuck in its profile does not hold up the answer that a command is not installed', { skip: process.platform === 'win32', timeout: 20_000 }, async (t) => {
  const { resolveCommand } = await import('./spawn.js'), was = process.env.SHELL, sh = join(cwd, 'stuck-shell'), note = join(cwd, 'stuck-pid')
  writeFileSync(sh, `#!/bin/sh\ntrap '' TERM\necho $$ > '${note}'\nfor i in $(seq 150); do sleep 0.1; done\n`, { mode: 0o755 }) // as an interactive shell does
  t.after(() => { if (was === undefined) delete process.env.SHELL; else process.env.SHELL = was })
  process.env.SHELL = sh
  const t0 = Date.now()
  assert.equal(await resolveCommand('definitely-not-installed-xyz'), undefined)
  assert.ok(Date.now() - t0 < 10_000, 'its limit is 3 s')
  assert.throws(() => process.kill(Number(readFileSync(note, 'utf8')), 0)) // and it is gone
})

test('no pty possible: line mode with a visible note, \\r becomes a newline and is echoed', async () => {
  ptyModule.set(null); ptyModule.script = false
  try {
    const r = rig()
    const p = r.ex.handle(r.spawnF('t4', ['-e', 'process.stdin.on("data",d=>console.log("got:"+String(d).trim()));process.stdin.on("end",()=>process.exit(0))'], { pty: { cols: 80, rows: 24 } }))
    await r.until(() => r.frames.some((x) => x.type === 'control' && x.event === 'started'))
    await r.ctl('t4', { op: 'stdin', data: 'hi\r' })
    await r.until(() => r.out('t4').includes('got:hi\r\n'))
    assert.match(r.out('t4'), /line mode/)
    assert.ok(r.out('t4').includes('hi\r\n')) // echoed
    await r.ctl('t4', { op: 'eof' })
    await p
  } finally { ptyModule.set(undefined); ptyModule.script = true }
})

test('spawn: stdin sent in the same tick as the spawn frame is not dropped (frames run concurrently)', async () => {
  const r = rig()
  const p = r.ex.handle(r.spawnF('early', ['-e', 'process.stdin.pipe(process.stdout)']))
  await r.ctl('early', { op: 'stdin', data: 'first\n' }) // before the command is resolved
  await r.until(() => r.out('early') === 'first\n')
  await r.until(() => r.frames.some((f) => f.type === 'control' && f.event === 'drain' && f.requestId === 'early'))
  await r.ctl('early', { op: 'eof' })
  await p
  assert.equal(r.exit('early')?.exitCode, 0)
})

test('replay spawn: chunks carry their byte offset; an attach resends from any line end, a commit lets the daemon forget', async () => {
  const r = rig()
  const p = r.ex.handle(r.spawnF('rp', ['-e', 'process.stdout.write("héllo\\n"); setTimeout(() => process.stdout.write("two\\nthree\\n"), 150); process.stdin.on("data", () => {}); setTimeout(() => process.exit(0), 1500)'], { replay: true }))
  await r.until(() => r.out('rp').includes('three'))
  const chunks = r.frames.filter((f): f is Extract<ResponseFrame, { type: 'client' }> => f.type === 'client' && f.requestId === 'rp')
  assert.equal(chunks[0]!.off, 0)
  assert.equal(chunks[1]!.off, Buffer.byteLength('héllo\n'))
  const all = Buffer.from('héllo\ntwo\nthree\n')
  // a restarted server: its cursor is the end of line 1 (a byte offset inside the first chunk's text if the chunks were joined)
  const from = Buffer.byteLength('héllo\n')
  r.frames.length = 0
  await r.ctl('rp', { op: 'attach', off: from })
  assert.ok(r.frames.some((f) => f.type === 'control' && f.event === 'attached' && f.bytes === all.length))
  const replayed = r.frames.filter((f): f is Extract<ResponseFrame, { type: 'client' }> => f.type === 'client')
  assert.equal(replayed.map((c) => c.chunk).join(''), 'two\nthree\n')
  assert.equal(replayed[0]!.off, from)
  // a cursor in the middle of a chunk is cut at that byte
  r.frames.length = 0
  await r.ctl('rp', { op: 'attach', off: Buffer.byteLength('héllo\ntwo\n') })
  assert.equal(r.out('rp'), 'three\n')
  // committed output is forgotten: an attach older than that is a gap
  await r.ctl('rp', { op: 'commit', off: all.length })
  r.frames.length = 0
  await r.ctl('rp', { op: 'attach', off: 0 })
  assert.equal(refusal(r.frames, 'rp'), SPAWN_GAP)
  await r.ctl('rp', { op: 'kill' })
  await p
})

test('replay spawn: attach to a process that is not here is refused as unknown', async () => {
  const r = rig()
  await r.ctl('nope', { op: 'attach', off: 0 })
  assert.equal(refusal(r.frames, 'nope'), SPAWN_UNKNOWN)
})

test('replay spawn: with no server in contact the child keeps running well past the window', async () => {
  const r = rig()
  const p = r.ex.handle(r.spawnF('dt', ['-e', `const chunk = "x".repeat(65536) + "\\n"; let n = 0; const t = setInterval(() => { process.stdout.write(chunk); if (++n >= 48) { clearInterval(t); process.stdout.write("done\\n"); setTimeout(() => process.exit(0), 3000) } }, 5)`], { replay: true }))
  await r.until(() => r.frames.some((f) => f.type === 'control' && f.event === 'started'))
  r.ex.setLink(false) // 3 MB is far past SPAWN_WINDOW (1 MB), never acked
  await r.until(() => r.out('dt').endsWith('done\n'), 15_000)
  assert.ok(Buffer.byteLength(r.out('dt')) > SPAWN_WINDOW * 2)
  await r.ctl('dt', { op: 'kill' })
  await p
})

test('two sessions never share fate: stopping one, or the link dropping, leaves the other with the same pid', async () => {
  const r = rig()
  const sleeper = ['-e', 'setInterval(() => {}, 1000)']
  const p1 = r.ex.handle(r.spawnF('s1', sleeper)); const p2 = r.ex.handle(r.spawnF('s2', sleeper))
  await r.until(() => r.frames.filter((f) => f.type === 'control' && f.event === 'started').length === 2)
  const pid = (id: string) => (r.frames.find((f) => f.type === 'control' && f.event === 'started' && f.requestId === id) as { pid: number }).pid
  const [pid1, pid2] = [pid('s1'), pid('s2')]
  assert.notEqual(pid1, pid2)
  const group = (p: number) => Number(require_ps(p)) // own process group: a signal to one group cannot reach the other
  assert.notEqual(group(pid1), group(pid2))
  r.ex.setLink(false) // the link drops: processes keep running
  await new Promise((res) => setTimeout(res, 300))
  process.kill(pid1, 0); process.kill(pid2, 0)
  await r.ctl('s1', { op: 'kill' }) // an explicit Stop of session 1
  await r.until(() => r.exit('s1'))
  process.kill(pid2, 0) // session 2 is the same process, still alive
  assert.equal(r.exit('s2'), undefined)
  r.ex.setLink(true)
  await r.ctl('s2', { op: 'kill' })
  await Promise.all([p1, p2])
})

/** An executor as the daemon has it: its sessions run under supervisors, whose sockets are in `root`. */
function supervised(root: string, over: Partial<SupervisorHost> = {}) {
  const frames: ResponseFrame[] = [], launched: string[] = []
  const reg = createSpawnRegistry(root, { bootId: 'b1' }), host = createSupervisorHost(root, reg)
  const launch: SupervisorHost['launch'] = (id, srv, spec) => { launched.push(id); return (over.launch ?? host.launch)(id, srv, spec) }
  const ex = createExecutor({ getSettings: () => base, send: (f) => frames.push(f), undoRoot: join(root, 'undo'), serverUrls: ['http://127.0.0.1:4000'], supervisor: { ...host, ...over, launch } })
  const run = (requestId: string) => ex.handle({ type: 'spawn', requestId, command: process.execPath, args: ['-e', 'console.log("ran")'], cwd, env: { PATH: process.env.PATH! }, replay: true, authorizedBy: 'standing' } as RequestFrame)
  return { frames, launched, run, out: () => frames.flatMap((f) => (f.type === 'client' && f.stream === 'stdout' ? [f.chunk] : [])).join('') }
}

const ID = '00000000-0000-4000-8000-000000000001'
/** A folder whose socket for ID has a path of exactly `bytes`. */
function rootFor(t: TestContext, bytes: number): string {
  const top = mkdtempSync(join(realpathSync('/tmp'), 'sup-')) // the system's own temp folder is too long on a Mac
  t.after(() => rmSync(top, { recursive: true, force: true }))
  const root = join(top, 'x'.repeat(bytes - Buffer.byteLength(join(top, 'sup', `${ID.slice(0, 24)}.sock`)) - 1))
  mkdirSync(root)
  return root
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

for (const [what, bytes, under] of [['the longest path a socket can have: under a supervisor', SOCK_MAX, true], ['one byte more: as a plain child', SOCK_MAX + 1, false]] as const) test(`spawn: a session runs in a data folder with ${what}`, { skip: !supervisionAvailable() }, async (t) => {
  const r = supervised(rootFor(t, bytes))
  await r.run(ID)
  assert.equal(r.out(), 'ran\n')
  assert.equal(r.launched.length, under ? 1 : 0)
  assert.equal((r.frames.find((f) => f.type === 'control' && f.event === 'exit') as { exitCode?: number }).exitCode, 0)
})

test('supervisor: one that comes up after the start was given up runs nothing', { skip: !supervisionAvailable() }, async (t) => {
  const root = rootFor(t, SOCK_MAX), node = join(root, 'slow-node'), ran = join(root, 'ran')
  writeFileSync(node, `#!/bin/sh\nsleep 0.6\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 })
  const host = createSupervisorHost(root, createSpawnRegistry(root, { bootId: 'b1' }), undefined, undefined, { node, upMs: 200 })
  await assert.rejects(host.launch(ID, 's1', { command: '/bin/sh', args: ['-c', `echo x > '${ran}'`], cwd, env: { PATH: process.env.PATH! } }), /did not start/)
  assert.deepEqual(readdirSync(join(root, 'sup')), []) // the config holds the session's variables
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(existsSync(ran), false)
})

test('supervisor: one that runs but cannot be reached ends its process when the start is given up', { skip: !supervisionAvailable() }, async (t) => {
  const root = rootFor(t, SOCK_MAX + 20), note = join(root, 'pid') // no socket can be there
  const host = createSupervisorHost(root, createSpawnRegistry(root, { bootId: 'b1' }), undefined, undefined, { upMs: 1500 })
  await assert.rejects(host.launch(ID, 's1', { command: '/bin/sh', args: ['-c', `echo $$ > '${note}'; exec sleep 60`], cwd, env: { PATH: process.env.PATH! } }), /did not start/)
  if (!existsSync(note)) return // it ended before its process had begun
  const pid = Number(readFileSync(note, 'utf8')), end = Date.now() + 5000
  while (alive(pid) && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
  assert.equal(alive(pid), false)
})

test('spawn: on a computer with no Node to run a supervisor, a session runs as a plain child', { skip: !supervisionAvailable() }, async (t) => {
  const root = rootFor(t, SOCK_MAX), said: string[] = []
  const none = createSupervisorHost(root, createSpawnRegistry(root, { bootId: 'b1' }), (m) => said.push(m), undefined, { node: Promise.resolve(undefined) })
  const r = supervised(root, { launch: none.launch })
  await r.run(ID)
  assert.equal(r.out(), 'ran\n')
  assert.equal((r.frames.find((f) => f.type === 'control' && f.event === 'exit') as { exitCode?: number }).exitCode, 0)
  assert.match(said.join(), /no Node\.js/)
  assert.equal(existsSync(join(root, 'sup')), false) // nothing left for a supervisor that is not coming
})

test('spawn: a session whose supervisor does not start is refused with the reason, not left without an answer', { skip: !supervisionAvailable() }, async (t) => {
  const r = supervised(rootFor(t, SOCK_MAX), { fits: () => true, launch: async () => { throw new Error('the process supervisor did not start') } })
  await r.run('x')
  assert.equal(refusal(r.frames, 'x'), 'Could not start this process on this computer: the process supervisor did not start')
})

test('spawn: a refused start does not repeat the arguments or variables Node objects to', async () => {
  const r = rig()
  await r.ex.handle(r.spawnF('n', ['-e', '1'], { env: { PATH: process.env.PATH!, KEY: 'my-own-value\0' } }))
  assert.equal(refusal(r.frames, 'n'), 'Could not start this process on this computer: ERR_INVALID_ARG_VALUE')
})
