import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SPAWN_WINDOW, type RequestFrame, type ResponseFrame } from '@boathouse/protocol'
import { createExecutor, HALTED, type DaemonSettings } from './executor.js'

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
  const ctl = (spawnId: string, c: Partial<Extract<RequestFrame, { type: 'spawn_ctl' }>> & { op: 'stdin' | 'eof' | 'ack' | 'resize' | 'kill' }) => ex.handle({ type: 'spawn_ctl', requestId: `c${Math.random()}`, spawnId, ...c })
  return { frames, ex, out, exit, until, spawnF, ctl }
}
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
  await r.ex.handle(r.spawnF('p', [], { pty: { cols: 80, rows: 24 } }))
  assert.match(refusal(r.frames, 'p')!, /terminal/)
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
