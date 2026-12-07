import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, UcHelloRequest } from '@boathouse/protocol'
import { createExecutor, type DaemonSettings } from '../../daemon/src/executor.js'
import { Bridge, OFFLINE_MESSAGE, SPAWN_UNSUPPORTED } from './bridge.js'
import { spawnRemote } from './bridge-spawn.js'
import { FakeClaude, makeCtx } from './testutil.js'

const hello: UcHelloRequest = {
  label: 'Mac', localRoot: '/', supervised: false, localToolPermission: 'always',
  capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true },
}
const root = realpathSync(mkdtempSync(join(tmpdir(), 'bspawn-')))

/** A real daemon executor on the far end of the bridge: polls frames, submits what the executor sends. `stop()` = the machine drops off. */
function rig(opts: { perm?: DaemonSettings['localToolPermission']; caps?: boolean } = {}) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const b = new Bridge(ctx.db, ctx.hub, { onlineMs: 150, offlineCheckMs: 20, pickupMs: 2000 })
  b.hello('m1', caps(opts.caps))
  const settings: DaemonSettings = { localToolPermission: opts.perm ?? 'always', localRoot: root }
  const ex = createExecutor({ getSettings: () => settings, send: (f) => b.submit('m1', [f]), undoRoot: join(root, 'undo'), deny: { home: root, dataRoot: join(root, '.bh') } })
  const sent: RequestFrame[] = []
  const send = b.send.bind(b)
  b.send = (m, f) => { sent.push(f); send(m, f) }
  let acks: string[] = []
  const pump = setInterval(() => {
    for (const r of b.poll('m1', acks, 10)) { acks.push(r.id); void ex.handle(r.frame) }
  }, 5)
  const stop = () => clearInterval(pump)
  return { b, ex, sent, stop, done: () => { stop(); ex.cancelAll(); cleanup() } }
}
const caps = (on = true): UcHelloRequest => (on ? hello : { ...hello, capabilities: { shell: true, read: true, ls: true, upload: true, download: true } })
const node = (r: ReturnType<typeof rig>, js: string, extra: Partial<Parameters<typeof spawnRemote>[1]> = {}) =>
  spawnRemote(r.b, { machineId: 'm1', command: process.execPath, args: ['-e', js], cwd: root, env: { PATH: process.env.PATH }, authorizedBy: 'approval', ...extra })
const exited = (p: ReturnType<typeof spawnRemote>) => new Promise<[number | null, string | null]>((res) => p.once('exit', (c, s) => res([c, s])))
const read = async (p: ReturnType<typeof spawnRemote>) => { let t = ''; for await (const c of p.stdout) t += c; return t }
const until = async (fn: () => unknown, ms = 5000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)) } }

test('stdin -> stdout round trip, multibyte split, stderr to onStderr, exit code', async () => {
  const r = rig()
  try {
    let err = ''
    const p = node(r, 'process.stdin.pipe(process.stdout); process.stdin.on("end",()=>{console.error("bye");process.exitCode=4})', { onStderr: (t) => { err += t } })
    const info = await p.ready
    assert.ok(info.pid && info.command)
    const out = read(p)
    const exit = exited(p)
    const big = 'é'.repeat(40_000) // > 64 KiB: more than one stdin frame
    p.stdin.write('hello\n')
    p.stdin.write(big)
    p.stdin.end()
    assert.equal(await out, 'hello\n' + big)
    assert.deepEqual(await exit, [4, null])
    assert.equal(err, 'bye\n')
    assert.ok(r.sent.filter((f) => f.type === 'spawn_ctl' && f.op === 'stdin').length >= 3)
    assert.equal(p.exitCode, 4)
  } finally { r.done() }
})

test('a picture-sized stdin write is pipelined: many frames per poll, not one round trip per 16 K chars, and arrives whole', async () => {
  const r = rig()
  try {
    const p = node(r, 'let n=0;process.stdin.on("data",(d)=>{n+=d.length});process.stdin.on("end",()=>process.stdout.write(String(n)))')
    await p.ready
    const out = read(p)
    const exit = exited(p)
    const line = JSON.stringify({ type: 'user', message: { content: [{ type: 'image', source: { type: 'base64', data: 'A'.repeat(2_000_000) } }] } }) + '\n' // a ~1.5 MB picture as the SDK sends it
    r.stop() // the daemon is slow: nothing is picked up yet
    const before = r.sent.filter((f) => f.type === 'spawn_ctl' && f.op === 'stdin').length
    let wrote = false
    p.stdin.write(line, () => { wrote = true })
    const queued = r.sent.filter((f) => f.type === 'spawn_ctl' && f.op === 'stdin').length - before
    assert.ok(queued > 10, `${queued} stdin frames queued before any drain`) // one at a time was 1
    assert.ok(queued <= 48, 'bounded: other frames for the machine still get through')
    const acks: string[] = []
    let polls = 0
    const pump = setInterval(() => { const got = r.b.poll('m1', acks, 20); if (got.length) polls++; for (const q of got) { acks.push(q.id); void r.ex.handle(q.frame) } }, 5) // 20 frames per poll, as the daemon asks
    try {
      await until(() => wrote, 10_000)
      p.stdin.end()
      assert.equal(await out, String(Buffer.byteLength(line)))
      await exit
      assert.ok(polls < 40, `${polls} polls with frames for ${Math.ceil(line.length / 16_384)} parts`) // one at a time needed a poll per part
    } finally { clearInterval(pump) }
  } finally { r.done() }
})

test('refused start: error, stdout ended, ready rejects, exit emitted', async () => {
  const r = rig({ perm: 'never' })
  try {
    const p = node(r, '0')
    const errP = new Promise<Error>((res) => p.once('error', res))
    const exit = exited(p)
    await assert.rejects(p.ready, /Never/)
    assert.match((await errP).message, /Never/)
    assert.equal(await read(p), '')
    assert.deepEqual(await exit, [null, 'SIGKILL'])
  } finally { r.done() }
})

test('old daemon without the spawn capability is refused up front, nothing queued', async () => {
  const r = rig({ caps: false })
  try {
    const p = node(r, '0')
    p.on('error', () => {})
    await assert.rejects(p.ready, { message: SPAWN_UNSUPPORTED })
    assert.equal(r.b.pending('m1'), 0)
  } finally { r.done() }
})

test('kill and abort signal end the process', async () => {
  const r = rig()
  try {
    const p = node(r, 'console.log("up");setInterval(()=>{},1000)')
    const exit = exited(p)
    await until(() => (p.stdout as { readableLength: number }).readableLength > 0)
    assert.equal(p.kill('SIGTERM'), true)
    assert.equal(p.killed, true)
    const [, sig] = await exit
    assert.equal(sig, 'SIGTERM')
    assert.equal(p.kill('SIGTERM'), false)
    const ac = new AbortController()
    const q = node(r, 'setInterval(()=>{},1000)', { signal: ac.signal })
    await q.ready
    const e2 = exited(q)
    ac.abort()
    assert.equal((await e2)[1], 'SIGTERM')
  } finally { r.done() }
})

test('stdout backpressure: acks only follow the consumer reading', async () => {
  const r = rig()
  try {
    const total = 4 * 1024 * 1024
    const p = node(r, `const b="x".repeat(65536);let n=0;(function w(){while(n<${total}){n+=b.length;if(!process.stdout.write(b)){process.stdout.once("drain",w);return}}process.stdout.write("END")})()`)
    const exit = exited(p)
    const acked = () => r.sent.reduce((n, f) => n + (f.type === 'spawn_ctl' && f.op === 'ack' ? f.bytes ?? 0 : 0), 0)
    await new Promise((res) => setTimeout(res, 700)) // nobody reads
    assert.ok(acked() < 512 * 1024, `acked ${acked()} while idle`)
    const got = await read(p)
    assert.equal(got.length, total + 3)
    await exit
    assert.ok(acked() > total - 1024 * 1024 && acked() <= total + 3, `acked ${acked()}`) // the tail after exit is not acked: nobody is left to pause
  } finally { r.done() }
})

test('machine goes offline mid-run: the process is not given up; the stream waits and is re-attached when the computer is back', async () => {
  const r = rig()
  try {
    const links: boolean[] = []
    const p = node(r, 'console.log("up");setInterval(()=>{},1000)', { onLink: (up: boolean) => links.push(up) })
    await p.ready
    p.on('error', () => {})
    r.stop() // the daemon stops polling; the machine row goes stale after onlineMs
    await until(() => links.includes(false), 5000)
    assert.equal(p.exitCode, null, 'not ended')
    assert.equal(p.killed, false, 'not killed')
    assert.equal(await Promise.race([exited(p).then(() => 'ended'), new Promise((res) => setTimeout(() => res('waiting'), 300))]), 'waiting')
    r.ex.cancelAll() // the far side ends it; its exit frame still reaches the waiting stream
    assert.deepEqual(await exited(p), [null, 'SIGKILL'])
  } finally { r.done() }
})

test('replay: false sends a plain spawn (nothing for the server to commit, no resume point), and the process still streams and exits', async () => {
  const r = rig()
  try {
    const asked: RequestFrame[] = []
    const request = r.b.request.bind(r.b)
    r.b.request = ((f: RequestFrame, o: never) => { asked.push(f); return request(f, o) }) as never
    const plain = node(r, 'process.stdout.write("hi\\n")', { replay: false })
    const kept = node(r, 'process.stdout.write("hi\\n")')
    await Promise.all([plain.ready, kept.ready])
    const frames = asked.filter((f) => f.type === 'spawn') as { replay?: boolean }[]
    assert.deepEqual(frames.map((f) => f.replay), [undefined, true])
    const end = exited(plain), keptEnd = exited(kept)
    assert.equal(await read(plain), 'hi\n')
    assert.deepEqual(await end, [0, null])
    await read(kept); await keptEnd
  } finally { r.done() }
})
