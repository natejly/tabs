// A remote coding session's `claude` lives on the remote daemon. The server going away and coming back must not restart, interrupt or duplicate it.
// Real daemon (main.ts as a child) against the real Bridge + /uc routes behind a chaos proxy; "server restart" = refuse connections, then a fresh Bridge on the same db.
// Own ports and data roots; kills only the pids it started.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { SPAWN_UNKNOWN } from '@boathouse/protocol'
import { Bridge, bridgeRoutes } from '../bridge.js'
import { spawnRemote, type RemoteProcess } from '../bridge-spawn.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { ChaosProxy } from './proxy.js'

const daemonDir = join(dirname(fileURLToPath(import.meta.url)), '../../../daemon')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (fn: () => unknown, ms: number, what: string) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error(`timeout: ${what}`); await sleep(25) } }
const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

// A stand-in for `claude`: one JSON line (with a uuid) every 100 ms, and an echo line for every line of stdin. Never exits on its own.
const PRODUCER = `
let n = 0
setInterval(() => process.stdout.write(JSON.stringify({ uuid: 'p' + n, n: n++ }) + '\\n'), 100)
let buf = ''
process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); process.stdout.write(JSON.stringify({ uuid: 'e-' + l, echo: l }) + '\\n') } })
`

async function rig() {
  const { ctx } = makeCtx(new FakeClaude([])) // never cleaned up: a server that "died" still has its timers in this process, and they read its database until the file is done (testutil removes the folder then)
  let bridge = new Bridge(ctx.db, ctx.hub, { onlineMs: 2000, offlineCheckMs: 200 })
  const mk = () => { const a = new Hono(); a.route('/uc', bridgeRoutes(bridge)); return a }
  let app = mk()
  const srv = serve({ fetch: (r: Request) => app.fetch(r), port: 0, hostname: '127.0.0.1' })
  await sleep(50)
  const proxy = await new ChaosProxy((srv.address() as { port: number }).port).start()
  const machineId = 'chaos-survive'
  const cred = bridge.mintCredential(machineId, 'chaos')
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'bh-survive-')))
  writeFileSync(join(dataRoot, 'settings.json'), JSON.stringify({ localToolPermission: 'always', localRoot: dataRoot }))
  const cwd = mkdtempSync(join(tmpdir(), 'bh-survive-cwd-'))
  const children: ChildProcess[] = []
  const pids: number[] = []
  const d = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: daemonDir, stdio: 'ignore', env: { ...process.env, BOATHOUSE_SERVER_URL: proxy.url, BOATHOUSE_UC_CREDENTIAL: cred, BOATHOUSE_DATA_ROOT: dataRoot, BOATHOUSE_MACHINE_ID: machineId } })
  children.push(d)
  await until(() => bridge.isOnline(machineId), 30_000, 'first connect')

  /** The consuming side: a transcript of every line, and the durable cursor (what a record on disk would hold across a server restart). */
  const store = { lines: [] as { uuid?: string; n?: number; echo?: string }[], cursor: 0, rid: '' }
  const consume = (p: RemoteProcess) => {
    let buf = ''
    p.stdout.on('data', (c: string) => {
      buf += c
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = JSON.parse(buf.slice(0, i)) as { uuid?: string; n?: number; echo?: string }
        buf = buf.slice(i + 1)
        store.lines.push(line) // "stored"
        if (line.uuid) p.consumed(line.uuid)
      }
    })
    p.on('error', () => {})
  }
  const start = async (): Promise<{ p: RemoteProcess; pid: number }> => {
    const p = spawnRemote(bridge, { machineId, command: process.execPath, args: ['-e', PRODUCER], cwd, env: { PATH: process.env.PATH }, authorizedBy: 'approval', onCursor: (o) => { store.cursor = o } })
    store.rid = p.rid
    consume(p)
    const { pid } = await p.ready
    pids.push(pid!)
    return { p, pid: pid! }
  }
  const adopt = (): RemoteProcess => {
    bridge.holdSpawn(machineId, store.rid)
    const p = spawnRemote(bridge, { machineId, command: 'claude', args: [], cwd: '', env: {}, authorizedBy: 'approval', adopt: { rid: store.rid, from: store.cursor }, onCursor: (o) => { store.cursor = o } })
    consume(p)
    return p
  }
  /** Server down for `ms`, then a fresh process (same db, no memory of the spawn) that holds the spawn it owns. */
  const restartServer = async (ms: number) => {
    proxy.refuse(true)
    await sleep(ms)
    bridge = new Bridge(ctx.db, ctx.hub, { onlineMs: 2000, offlineCheckMs: 200 })
    app = mk()
    bridge.holdSpawn(machineId, store.rid) // what boot recovery does for a session whose record names this spawn
    let hello = false
    bridge.onOnline(machineId, () => { hello = true }) // its real hello, not the stale lastSeen the db still holds
    proxy.refuse(false)
    await until(() => hello, 30_000, 'daemon back on the new server')
  }
  return {
    get bridge() { return bridge }, store, start, adopt, restartServer, pids, machineId, proxy,
    done: async () => { for (const pid of pids) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }; for (const c of children) try { c.kill('SIGKILL') } catch { /* gone */ }; await proxy.stop(); (srv as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); srv.close() },
  }
}

const contiguous = (lines: { n?: number }[]): void => {
  const ns = lines.filter((l) => l.n !== undefined).map((l) => l.n!)
  assert.ok(ns.length > 5, `only ${ns.length} lines`)
  ns.forEach((n, i) => assert.equal(n, i, `gap or duplicate at line ${i}: got ${n} (${ns.slice(Math.max(0, i - 3), i + 3).join(',')})`))
}

// REMOTE_SURVIVE_LONG_MS=120000 runs the 2-minute case
for (const ms of [5000, Number(process.env.REMOTE_SURVIVE_LONG_MS) || 25_000]) {
  test(`server down ${ms / 1000} s: the same process keeps running, no gap, no duplicate, no restart`, { timeout: 200_000 }, async () => {
    const r = await rig()
    try {
      const { pid } = await r.start()
      await until(() => r.store.lines.length >= 8, 10_000, 'first output')
      const before = r.store.lines.length
      await r.restartServer(ms)
      const p2 = r.adopt()
      const att = await p2.ready
      assert.equal(att.pid, pid, 'the daemon attached the same process')
      assert.ok(pidAlive(pid), 'the claude stand-in never died')
      const after = r.store.lines.length
      await until(() => r.store.lines.length >= after + 10, 15_000, 'output continues after the adoption')
      assert.ok(r.store.lines.length > before + Math.floor(ms / 100) * 0.5 || ms < 10_000, 'output produced while the server was down was replayed')
      contiguous(r.store.lines)
      assert.ok(pidAlive(pid))
      assert.equal(r.store.lines.filter((l) => l.echo).length, 0)
    } finally { await r.done() }
  })
}

test('a message sent while the server was down or reconnecting is delivered once, after the adoption', { timeout: 90_000 }, async () => {
  const r = await rig()
  try {
    const { pid } = await r.start()
    await until(() => r.store.lines.length >= 5, 10_000, 'first output')
    await r.restartServer(3000)
    const p2 = r.adopt()
    p2.stdin.write('hello owner\n') // before the attach has answered: held, then delivered
    await p2.ready
    await until(() => r.store.lines.some((l) => l.echo === 'hello owner'), 10_000, 'echo')
    await sleep(1500)
    assert.equal(r.store.lines.filter((l) => l.echo === 'hello owner').length, 1, 'delivered exactly once')
    contiguous(r.store.lines)
    assert.ok(pidAlive(pid))
  } finally { await r.done() }
})

test('the spawn genuinely died: the attach is refused, and a fallback starts exactly one claude', { timeout: 90_000 }, async () => {
  const r = await rig()
  try {
    const { pid } = await r.start()
    await until(() => r.store.lines.length >= 5, 10_000, 'first output')
    r.proxy.refuse(true)
    process.kill(pid, 'SIGKILL') // our own child, by pid
    await until(() => !pidAlive(pid), 5000, 'dead')
    await r.restartServer(1000)
    const p2 = r.adopt()
    await assert.rejects(p2.ready, (e: Error) => e.message.includes(SPAWN_UNKNOWN) || /not running/.test(e.message))
    r.bridge.releaseSpawn(r.machineId, r.store.rid)
    r.store.lines.length = 0; r.store.cursor = 0
    const again = await r.start() // the existing resume path starts one new process
    assert.notEqual(again.pid, pid)
    await until(() => r.store.lines.length >= 3, 10_000, 'the new process produces')
    assert.ok(pidAlive(again.pid))
    assert.ok(!pidAlive(pid))
  } finally { await r.done() }
})

after(() => console.log('REMOTE SURVIVE chaos done'))
