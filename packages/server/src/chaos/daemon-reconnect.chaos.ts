// Auto-reconnect of the REAL daemon (main.ts as a child process) against the real Bridge + /uc routes behind a chaos proxy.
// Every test prints "RECONNECT <case>: <ms>" (link restored -> the daemon's hello reached the server). Own ports and data roots.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { Bridge, bridgeRoutes } from '../bridge.js'
import { spawnRemote } from '../bridge-spawn.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { ChaosProxy } from './proxy.js'

const daemonDir = join(dirname(fileURLToPath(import.meta.url)), '../../../daemon')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (fn: () => unknown, ms: number, what: string) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error(`timeout: ${what}`); await sleep(25) } }
const results: string[] = []
const report = (name: string, ms: number) => { results.push(`${name}: ${ms} ms`); console.log(`RECONNECT ${name}: ${ms} ms`) }
const MAX_MS = 8000 // backoff cap is 5 s (+20% jitter) plus a hello round trip

async function rig() {
  const { ctx } = makeCtx(new FakeClaude([])) // never cleaned up: a server that "died" still has its timers in this process, and they read its database until the file is done (testutil removes the folder then)
  let bridge = new Bridge(ctx.db, ctx.hub, { onlineMs: 2000, offlineCheckMs: 200 }) // short window so "offline" is observable
  const hellos: number[] = []
  const mk = () => { const a = new Hono(); a.use('/uc/hello', async (c, n) => { hellos.push(Date.now()); await n() }); a.route('/uc', bridgeRoutes(bridge)); return a }
  let app = mk()
  const srv = serve({ fetch: (r: Request) => app.fetch(r), port: 0, hostname: '127.0.0.1' })
  await sleep(50)
  const proxy = await new ChaosProxy((srv.address() as { port: number }).port).start()
  const machineId = 'chaos-reconnect'
  const cred = bridge.mintCredential(machineId, 'chaos')
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'bh-reconn-')))
  writeFileSync(join(dataRoot, 'settings.json'), JSON.stringify({ localToolPermission: 'always', localRoot: dataRoot }))
  const children: ChildProcess[] = []
  const startDaemon = () => {
    const d = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: daemonDir, stdio: 'ignore', env: { ...process.env, BOATHOUSE_SERVER_URL: proxy.url, BOATHOUSE_UC_CREDENTIAL: cred, BOATHOUSE_DATA_ROOT: dataRoot, BOATHOUSE_MACHINE_ID: machineId } })
    children.push(d)
    return d
  }
  return {
    get bridge() { return bridge }, proxy, machineId, hellos, dataRoot, startDaemon,
    restartServer: () => { bridge = new Bridge(ctx.db, ctx.hub, { onlineMs: 2000, offlineCheckMs: 200 }); app = mk() },
    done: async () => { for (const c of children) try { c.kill('SIGKILL') } catch { /* gone */ }; await proxy.stop(); (srv as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); srv.close() },
  }
}

/** Network down (blackhole) for `ms`, then a clean close of every socket: time until the daemon's hello lands again. */
async function outage(name: string, ms: number) {
  const r = await rig()
  try {
    r.startDaemon()
    await until(() => r.bridge.isOnline(r.machineId), 30_000, 'first connect')
    r.proxy.blackhole(true)
    await sleep(ms)
    await until(() => !r.bridge.isOnline(r.machineId), 5000, 'offline during the outage')
    let cameBack = 0
    r.bridge.onOnline(r.machineId, () => { cameBack = Date.now() })
    const n = r.hellos.length
    const t0 = Date.now()
    r.proxy.blackhole(false)
    await until(() => r.hellos.length > n, 30_000, 'hello after the link returned')
    const ms2 = Date.now() - t0
    report(name, ms2)
    assert.ok(ms2 < MAX_MS, `reconnect took ${ms2} ms`)
    await until(() => cameBack, 2000, 'onOnline fired')
    assert.ok(cameBack - t0 < MAX_MS)
    report(`${name} (bridge.onOnline)`, cameBack - t0)
    assert.ok(r.bridge.isOnline(r.machineId))
  } finally { await r.done() }
}

test('network blackhole 5 s then clean close: back within seconds, not a 30 s backoff', () => outage('blackhole 5 s', 5000))
test('network blackhole 60 s then clean close', { timeout: 150_000 }, () => outage('blackhole 60 s', 60_000))
test('network blackhole 150 s (time-shrunk stand-in for 10 min: the daemon backoff is capped, so longer adds nothing)', { timeout: 300_000 }, () => outage('blackhole 150 s', 150_000))

test('server restart while the daemon runs: reconnects by itself', { timeout: 90_000 }, async () => {
  const r = await rig()
  try {
    r.startDaemon()
    await until(() => r.bridge.isOnline(r.machineId), 30_000, 'first connect')
    r.proxy.refuse(true) // server process down
    await sleep(3000)
    r.restartServer() // fresh in-memory state, same db
    const n = r.hellos.length
    const t0 = Date.now()
    r.proxy.refuse(false)
    await until(() => r.hellos.length > n && r.bridge.isOnline(r.machineId), 30_000, 'online on the new server')
    const ms = Date.now() - t0
    report('server restart', ms)
    assert.ok(ms < MAX_MS)
  } finally { await r.done() }
})

test('daemon process restart: online again, a coding session keeps its process, and the stream of a process that died with the daemon is ended', { timeout: 90_000 }, async () => {
  const r = await rig()
  try {
    const d1 = r.startDaemon()
    await until(() => r.bridge.isOnline(r.machineId), 30_000, 'first connect')
    // `replay` (the default, coding sessions) runs under a supervisor of its own, which outlives the daemon; without it the process goes with the daemon.
    const start = (replay: boolean) => {
      const p = spawnRemote(r.bridge, { machineId: r.machineId, command: '/bin/sleep', args: ['120'], cwd: mkdtempSync(join(tmpdir(), 'bh-reconn-cwd-')), env: { PATH: process.env.PATH }, authorizedBy: 'approval', replay })
      const s = { p, ended: 0, pid: 0 }
      p.on('error', () => {})
      p.once('exit', () => { s.ended = Date.now() })
      return s
    }
    const session = start(true), plain = start(false)
    for (const s of [session, plain]) s.pid = (await s.p.ready).pid!
    d1.kill('SIGKILL') // our own child, by pid
    await until(() => d1.exitCode !== null || d1.signalCode !== null, 5000, 'daemon dead')
    const n = r.hellos.length
    const t0 = Date.now()
    r.startDaemon()
    await until(() => r.hellos.length > n, 30_000, 'new daemon hello')
    report('daemon restart (hello, includes node+tsx start-up)', Date.now() - t0)
    await until(() => plain.ended, 8000, 'stale stream ended by the new boot id')
    report('daemon restart (session reconciled)', plain.ended - t0)
    assert.ok(r.bridge.isOnline(r.machineId))
    await sleep(11_000) // past the 10 s the server gives a process the daemon does not list
    assert.equal(session.ended, 0, 'the session is still attached')
    process.kill(session.pid, 0) // throws when it is gone
    session.p.kill('SIGKILL') // through the new daemon
    await until(() => session.ended, 8000, 'the new daemon stops the session it took over')
    await until(() => { try { process.kill(session.pid, 0); return false } catch { return true } }, 5000, 'its process is gone')
  } finally { await r.done() }
})

test('an offline computer coming back fires bridge.onOnline on its hello', { timeout: 60_000 }, async () => {
  const r = await rig()
  try {
    const d = r.startDaemon()
    await until(() => r.bridge.isOnline(r.machineId), 30_000, 'first connect')
    d.kill('SIGKILL')
    await until(() => d.exitCode !== null || d.signalCode !== null, 5000, 'daemon dead')
    await until(() => !r.bridge.isOnline(r.machineId), 8000, 'offline')
    let fired = 0
    r.bridge.onOnline(r.machineId, () => { fired = Date.now() })
    const t0 = Date.now()
    r.startDaemon()
    await until(() => fired, 30_000, 'onOnline')
    report('offline machine back (onOnline, includes daemon start-up)', fired - t0)
  } finally { await r.done() }
})

after(() => console.log('RECONNECT SUMMARY\n' + results.join('\n')))
