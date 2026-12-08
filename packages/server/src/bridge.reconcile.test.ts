import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { createServer, Socket, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import type { UcHelloRequest } from '@boathouse/protocol'
import { createExecutor } from '../../daemon/src/executor.js'
import { createTransport } from '../../daemon/src/transport.js'
import { Bridge, HELPER_RESTARTED, MachineOfflineError, SPAWN_REAPED, bridgeRoutes } from './bridge.js'
import { spawnRemote } from './bridge-spawn.js'
import { FakeClaude, makeCtx } from './testutil.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (fn: () => unknown, ms = 10_000, what = 'condition') => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error(`timeout: ${what}`); await sleep(25) } }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const root = realpathSync(mkdtempSync(join(tmpdir(), 'brecon-')))

/** Our own TCP hop so a test can cut the link (refuse) and restore it. */
class Hop {
  port = 0; refusing = false
  private socks = new Set<Socket>(); private srv!: Server
  constructor(private target: () => number) {}
  async start() {
    this.srv = createServer((c) => {
      if (this.refusing) return void c.destroy()
      const up = new Socket().connect(this.target(), '127.0.0.1')
      for (const s of [c, up]) { this.socks.add(s); s.on('close', () => { this.socks.delete(s); (s === c ? up : c).destroy() }); s.on('error', () => s.destroy()) }
      c.pipe(up); up.pipe(c)
    })
    await new Promise<void>((r) => this.srv.listen(0, '127.0.0.1', r))
    this.port = (this.srv.address() as { port: number }).port
  }
  drop() { for (const s of this.socks) s.destroy() }
  stop() { this.drop(); this.srv.close() }
}

async function rig(bridgeOpts: ConstructorParameters<typeof Bridge>[2] = {}) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let bridge = new Bridge(ctx.db, ctx.hub, bridgeOpts)
  const app = () => { const a = new Hono(); a.route('/uc', bridgeRoutes(bridge)); return a }
  let current = app()
  const srv = serve({ fetch: (r: Request) => current.fetch(r), port: 0, hostname: '127.0.0.1' })
  await sleep(50)
  const hop = new Hop(() => (srv.address() as { port: number }).port)
  await hop.start()
  const machineId = 'm-recon'
  const cred = bridge.mintCredential(machineId, 'recon')
  const daemons: { stop: () => void; ex: ReturnType<typeof createExecutor> }[] = []
  /** A real transport + executor like main.ts builds; `crash()` drops the transport but leaves its children running (a SIGKILLed daemon). */
  const daemon = (bootId: string) => {
    const ac = new AbortController()
    let ex!: ReturnType<typeof createExecutor>
    const t = createTransport({
      serverUrl: `http://127.0.0.1:${hop.port}`, credential: cred, machineId, signal: ac.signal, safetyPollMs: 100, minBackoffMs: 50, maxBackoffMs: 300,
      hello: (): UcHelloRequest => ({ label: 'd', localRoot: root, supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, bootId, liveSpawns: ex.liveSpawns() }),
    })
    ex = createExecutor({ journal: null, getSettings: () => ({ localToolPermission: 'always', localRoot: root }), send: t.send })
    void t.run((f) => ex.handle(f))
    const d = { ex, t, crash: () => ac.abort(), stop: () => { ac.abort(); ex.cancelAll() } }
    daemons.push(d)
    return d
  }
  return {
    get bridge() { return bridge }, hop, machineId, daemon,
    restartServer: () => { bridge = new Bridge(ctx.db, ctx.hub, bridgeOpts); current = app() },
    done: () => { for (const d of daemons) d.stop(); hop.stop(); (srv as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); srv.close(); cleanup() },
  }
}
const sleeper = (b: Bridge, machineId: string, extra: Partial<Parameters<typeof spawnRemote>[1]> = {}) =>
  spawnRemote(b, { machineId, command: '/bin/sleep', args: ['60'], cwd: root, env: { PATH: process.env.PATH }, authorizedBy: 'approval', ...extra })
const ended = (p: ReturnType<typeof spawnRemote>) => new Promise<[number | null, string | null]>((res) => p.once('exit', (c, s) => res([c, s])))

test('a daemon restart with a live spawn ends the server-side stream instead of hanging (bootId changed)', async () => {
  const r = await rig({ onlineMs: 5000, offlineCheckMs: 100 })
  try {
    const d1 = r.daemon('boot-1')
    await until(() => r.bridge.isOnline(r.machineId), 5000, 'online')
    const p = sleeper(r.bridge, r.machineId)
    p.on('error', () => {})
    const { pid } = await p.ready
    let exited = false
    void ended(p).then(() => { exited = true })
    d1.crash() // SIGKILL: the old process is gone within the online window, so watchOffline never fires
    const t0 = Date.now()
    r.daemon('boot-2')
    await until(() => exited, 6000, 'stream to end after the restart')
    assert.ok(Date.now() - t0 < 6000)
    assert.equal(p.exitCode, null)
    assert.ok(r.bridge.machines.get(r.machineId)?.bootId === 'boot-2')
    process.kill(pid!, 'SIGKILL') // the orphan the crashed daemon left (a real SIGKILLed daemon cannot clean up either)
  } finally { r.done() }
})

test('the same daemon process reconnecting (same bootId) fails nothing and keeps its spawn', async () => {
  const r = await rig({ onlineMs: 5000, offlineCheckMs: 100 })
  try {
    r.daemon('boot-1')
    await until(() => r.bridge.isOnline(r.machineId))
    const p = sleeper(r.bridge, r.machineId)
    p.on('error', () => {})
    await p.ready
    let exited = false
    void ended(p).then(() => { exited = true })
    r.hop.drop() // the link blips; the daemon reconnects and says hello again with the same bootId and its spawn
    await sleep(1500)
    assert.equal(exited, false)
    assert.equal(r.bridge.wantedSpawns(r.machineId).size, 1)
    p.kill('SIGKILL')
    await until(() => exited, 5000, 'killed spawn exits')
  } finally { r.done() }
})

test('a long link drop does not end or kill the process: the stream waits, then takes it up again when the link returns', async () => {
  const r = await rig({ onlineMs: 600, offlineCheckMs: 100 })
  try {
    const d = r.daemon('boot-1')
    await until(() => r.bridge.isOnline(r.machineId))
    const links: boolean[] = []
    const p = sleeper(r.bridge, r.machineId, { onLink: (up) => links.push(up) })
    p.on('error', () => {})
    const { pid } = await p.ready
    r.hop.refusing = true; r.hop.drop()
    await until(() => links.includes(false), 8000, 'the stream noticed the drop')
    assert.equal(p.exitCode, null, 'the session is not given up')
    await sleep(800)
    assert.ok(alive(pid!), 'still running on the far side, and nothing queued to kill it')
    r.hop.refusing = false
    d.t.nudge()
    await until(() => links.includes(true), 8000, 'attached again')
    assert.ok(alive(pid!))
    assert.equal(p.exitCode, null)
    p.kill('SIGKILL')
    await ended(p)
  } finally { r.done() }
})

test('after a server restart (nobody waits for any spawn) the daemon kills the spawns it reports in hello', async () => {
  const r = await rig({ onlineMs: 5000, offlineCheckMs: 100 })
  try {
    r.daemon('boot-1')
    await until(() => r.bridge.isOnline(r.machineId))
    const p = sleeper(r.bridge, r.machineId)
    p.on('error', () => {})
    const { pid } = await p.ready
    const old = r.bridge
    r.restartServer() // queues and waiting handlers are gone
    r.hop.drop()
    await until(() => !alive(pid!), 8000, 'unclaimed spawn killed by reconcile')
    for (const id of old.wantedSpawns(r.machineId)) old.submit(r.machineId, [{ type: 'control', requestId: id, event: 'exit', exitCode: null, signal: 'SIGKILL' }]) // end the old server's 24 h wait so the process can exit
  } finally { r.done() }
})

test('spawnRemote against an offline machine rejects quickly with MachineOfflineError', async () => {
  const r = await rig({ onlineMs: 100 })
  try {
    r.bridge.hello(r.machineId, { label: 'gone', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } })
    await sleep(250)
    const p = sleeper(r.bridge, r.machineId)
    p.on('error', () => {})
    const t0 = Date.now()
    await assert.rejects(p.ready, (e) => e instanceof MachineOfflineError)
    assert.ok(Date.now() - t0 < 1000)
  } finally { r.done() }
})

const helloOf = (extra: Partial<UcHelloRequest> = {}): UcHelloRequest => ({ label: 'x', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, ...extra })

test('hello reconcile: unwanted live spawns get a kill; a started spawn missing from liveSpawns fails after the grace; exec acked by a dead boot fails', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const b = new Bridge(ctx.db, ctx.hub, { reconcileGraceMs: 100, onlineMs: 60_000 })
  const stop = new AbortController() // pending requests hold 60 s timers: abort them so the process can exit
  try {
    b.hello('m', helloOf({ bootId: 'a', liveSpawns: [] }))
    const frames: { type: string; [k: string]: unknown }[] = []
    const p = b.request({ type: 'spawn', requestId: 's1', command: '/x', args: [], cwd: '/', authorizedBy: 'approval' }, { timeoutMs: 60_000, machineId: 'm', signal: stop.signal, onFrame: (f) => frames.push(f) })
    const e = b.request({ type: 'exec', requestId: 'e1', kind: 'shell', command: 'x', timeoutSec: 5, authorizedBy: 'standing' }, { timeoutMs: 60_000, machineId: 'm', signal: stop.signal })
    const settled = { p: false, e: false }
    p.then(() => (settled.p = true), () => (settled.p = true)); e.then(() => (settled.e = true), () => (settled.e = true))
    const got = b.poll('m', [], 10)
    assert.equal(got.length, 2)
    b.poll('m', got.map((g) => g.id), 10) // acked
    b.submit('m', [{ type: 'control', requestId: 's1', event: 'started', pid: 1 }])
    // an unknown spawn the daemon still runs is killed; the wanted one (s1) is not
    b.hello('m', helloOf({ bootId: 'a', liveSpawns: ['s1', 'ghost'] }))
    const kills = b.poll('m', [], 10).filter((g) => g.frame.type === 'spawn_ctl')
    assert.deepEqual(kills.map((k) => (k.frame as { spawnId: string }).spawnId), ['ghost'])
    assert.equal(settled.p, false)
    // s1 missing for longer than the grace: failed
    b.hello('m', helloOf({ bootId: 'a', liveSpawns: [] }))
    await until(() => settled.p, 2000, 's1 failed after the grace')
    assert.equal(frames.at(-1)?.type, 'refused')
    // e1 was acked by boot a; a new boot id fails it with the restart message
    assert.equal(settled.e, false)
    b.hello('m', helloOf({ bootId: 'b', liveSpawns: [] }))
    await until(() => settled.e, 1000, 'e1 failed by the new boot')
    await assert.doesNotReject(e) // refused is a normal terminal frame
    assert.equal(((await e) as { reason: string }).reason, HELPER_RESTARTED)
  } finally { stop.abort(); cleanup() }
})

test('hello reapedSpawns: the waiter of a spawn the daemon killed at boot fails at once with a clear reason, and the session can spawn again', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const b = new Bridge(ctx.db, ctx.hub, { reconcileGraceMs: 60_000, onlineMs: 60_000 }) // the grace must not be what ends it
  const stop = new AbortController()
  try {
    b.hello('m', helloOf({ bootId: 'a', liveSpawns: [] }))
    const frames: { type: string; [k: string]: unknown }[] = []
    const p = b.request({ type: 'spawn', requestId: 's1', command: '/x', args: [], cwd: '/', authorizedBy: 'approval' }, { timeoutMs: 60_000, machineId: 'm', signal: stop.signal, onFrame: (f) => frames.push(f) })
    const got = b.poll('m', [], 10)
    b.poll('m', got.map((g) => g.id), 10)
    b.submit('m', [{ type: 'control', requestId: 's1', event: 'started', pid: 1 }])
    // the daemon was SIGKILLed, restarted, and stopped the orphan before saying hello
    b.hello('m', helloOf({ bootId: 'b', liveSpawns: [], reapedSpawns: ['s1', 'unknown'] }))
    const end = (await p) as { type: string; reason?: string }
    assert.equal(end.type, 'refused'); assert.equal(end.reason, SPAWN_REAPED)
    assert.equal(frames.at(-1)?.type, 'refused')
    // the runner's resume path asks for a fresh spawn: it is delivered to the new daemon
    const p2 = b.request({ type: 'spawn', requestId: 's2', command: '/x', args: [], cwd: '/', authorizedBy: 'approval' }, { timeoutMs: 60_000, machineId: 'm', signal: stop.signal })
    p2.catch(() => {})
    assert.deepEqual(b.poll('m', [], 10).map((g) => g.id && (g.frame as { requestId: string }).requestId), ['s2'])
  } finally { stop.abort(); cleanup() }
})
