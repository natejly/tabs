import assert from 'node:assert/strict'
import { spawn as spawnProc, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createExecutor } from './executor.js'
import { createTransport } from './transport.js'

const body = (req: IncomingMessage) =>
  new Promise<any>((res) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => res(s ? JSON.parse(s) : {})) })
const until = async (cond: () => boolean, ms = 10_000) => {
  const t0 = Date.now()
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await new Promise((r) => setTimeout(r, 25)) }
}

/** Stand-in /uc/* server that can be stopped and started again on the same port. */
class Stub {
  hellos = 0
  helloBodies: { liveSpawns?: string[]; reapedSpawns?: string[]; bootId?: string }[] = []
  holdAcks = false // the ack never reaches us: the daemon died with it still in its next poll
  frames: ResponseFrame[] = []
  queue: { id: string; frame: RequestFrame }[] = []
  watchers: ServerResponse[] = []
  port = 0
  private srv?: Server
  async start() {
    const srv = createServer(async (req, res) => {
      if (req.url === '/uc/watch') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(`event: connected\ndata: {}\n\n`)
        this.watchers.push(res)
        return
      }
      const b = await body(req)
      if (req.url === '/uc/hello') { this.hellos++; this.helloBodies.push(b) }
      if (req.url === '/uc/submit') this.frames.push(...b.frames)
      if (req.url === '/uc/poll') {
        if (!this.holdAcks) this.queue = this.queue.filter((q) => !b.ackIds.includes(q.id))
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ requests: this.queue.map((q) => ({ ...q, enqueuedAtMs: 0 })) }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    })
    await new Promise<void>((r) => srv.listen(this.port, '127.0.0.1', r))
    this.port = (srv.address() as { port: number }).port
    this.srv = srv
  }
  async stop() {
    this.watchers.forEach((w) => w.destroy()); this.watchers = []
    this.srv?.closeAllConnections()
    await new Promise<void>((r) => this.srv!.close(() => r()))
  }
  notify() { this.watchers.forEach((w) => w.write(`event: notify\ndata: {"pendingCount":${this.queue.length}}\n\n`)) }
}

function daemon(s: Stub, root: string, opts: { watchStallMs?: number } = {}) {
  const ac = new AbortController()
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${s.port}`, credential: 'cred', machineId: 'chaos-m1', signal: ac.signal,
    safetyPollMs: 200, minBackoffMs: 50, maxBackoffMs: 400,
    hello: () => ({ label: 'chaos', localRoot: root, supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }) as any,
    ...opts,
  })
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'always', localRoot: root }) as any, send: t.send, journalRoot: root })
  const running = t.run(ex.handle)
  return { t, kill: async () => { ac.abort(); await running } }
}

const exec = (id: string, command: string): { id: string; frame: RequestFrame } => ({ id: `q-${id}`, frame: { type: 'exec', requestId: id, kind: 'shell', command, timeoutSec: 20, authorizedBy: 'standing' } })
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'bh-chaos-d-')))

test('result frames survive a server outage longer than 5s and arrive in order after recovery', async () => {
  const root = tmp()
  const s = new Stub()
  await s.start()
  const d = daemon(s, root)
  try {
    await until(() => s.hellos > 0)
    await s.stop()
    const frames: ResponseFrame[] = [
      { type: 'control', requestId: 'r1', event: 'started' },
      { type: 'client', requestId: 'r1', stream: 'stdout', chunk: 'hi\n' },
      { type: 'control', requestId: 'r1', event: 'exit', exitCode: 0 } as ResponseFrame,
    ]
    frames.forEach((f) => d.t.send(f))
    await new Promise((r) => setTimeout(r, 5800)) // the old code gave up after ~5s
    await s.start()
    await until(() => s.frames.length >= 3)
    assert.deepEqual(s.frames, frames)
  } finally { await d.kill(); await s.stop() }
})

test('daemon killed mid-request and restarted: request ran exactly once, never redelivered', async () => {
  const root = tmp()
  const marker = join(root, 'ran')
  const s = new Stub()
  await s.start()
  s.queue.push(exec('r1', `echo x >> ${marker}; sleep 1`))
  const d1 = daemon(s, root)
  let d2: ReturnType<typeof daemon> | undefined
  try {
    await until(() => s.hellos > 0)
    s.notify()
    await until(() => s.frames.some((f) => f.type === 'control' && f.event === 'started'))
    await until(() => s.queue.length === 0) // acked while still running
    await d1.kill() // the transport and its in-memory dedupe are gone
    d2 = daemon(s, root)
    await until(() => s.hellos >= 2)
    s.queue.push(exec('r2', `echo y >> ${marker}`)) // the restarted daemon is usable
    s.notify()
    await until(() => s.frames.some((f) => f.requestId === 'r2' && f.type === 'control' && f.event === 'exit'))
    assert.equal(readFileSync(marker, 'utf8'), 'x\ny\n', 'r1 executed once, r2 once')
    assert.equal(s.frames.filter((f) => f.requestId === 'r1' && f.type === 'control' && f.event === 'started').length, 1)
  } finally { await d1.kill(); await d2?.kill(); await s.stop() }
})

test('server restart while connected: daemon reconnects and a new request works', async () => {
  const root = tmp()
  const s = new Stub()
  await s.start()
  const d = daemon(s, root)
  try {
    await until(() => s.hellos === 1)
    await s.stop()
    await new Promise((r) => setTimeout(r, 600)) // a few failed reconnects (backoff)
    await s.start()
    await until(() => s.hellos >= 2 && s.watchers.length === 1)
    s.queue.push(exec('r1', 'echo after'))
    s.notify()
    await until(() => s.frames.some((f) => f.type === 'client' && f.chunk === 'after\n'))
  } finally { await d.kill(); await s.stop() }
})

test('silent watch stream (half-open connection) is abandoned after watchStallMs', async () => {
  const root = tmp()
  const s = new Stub()
  await s.start()
  const d = daemon(s, root, { watchStallMs: 300 })
  try {
    await until(() => s.watchers.length === 1)
    await until(() => s.hellos >= 2, 5000) // the server never wrote again: stall -> reconnect
  } finally { await d.kill(); await s.stop() }
})

test('daemon killed AFTER pickup but BEFORE its ack: the redelivered frame is not run a second time', async () => {
  const root = tmp()
  const marker = join(root, 'ran')
  const s = new Stub()
  await s.start()
  // the stub never removes the frame from its queue until it sees an ack for it: like the server's 30 s redelivery
  s.holdAcks = true
  s.queue.push(exec('r1', `echo run >> ${marker}; sleep 1`))
  const d1 = daemon(s, root)
  let d2: ReturnType<typeof daemon> | undefined
  try {
    await until(() => s.hellos > 0)
    s.notify()
    await until(() => s.frames.some((f) => f.type === 'control' && f.event === 'started'))
    await d1.kill() // dies before the next poll could carry the ack: the frame is still queued
    await new Promise((r) => setTimeout(r, 300)) // a poll already on the wire when it died lands first
    assert.equal(s.queue.length, 1, 'never acked')
    s.holdAcks = false
    d2 = daemon(s, root) // restarted daemon: same data root, fresh memory
    await until(() => s.hellos >= 2)
    await until(() => s.frames.some((f) => f.type === 'refused' && f.requestId === 'r1'), 5000)
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(readFileSync(marker, 'utf8'), 'run\n', 'exactly one run')
  } finally { await d1.kill(); await d2?.kill(); await s.stop() }
})

// ---- the real daemon (main.ts) SIGKILLed with live spawned children ----
const daemonDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms))
const spawnFrame = (id: string, root: string, script: string): { id: string; frame: RequestFrame } => ({ id: `q-${id}`, frame: { type: 'spawn', requestId: id, command: '/bin/sh', args: ['-c', script], cwd: root, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, authorizedBy: 'approval' } })

/** Real main.ts as a child process against the stub, own data root. `kill()` is SIGKILL: no exit handler runs. */
function realDaemon(s: Stub, root: string, env: Record<string, string> = {}) {
  const c: ChildProcess = spawnProc(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: daemonDir, stdio: process.env.CHAOS_DEBUG ? 'inherit' : 'ignore',
    env: { ...process.env, BOATHOUSE_SERVER_URL: `http://127.0.0.1:${s.port}`, BOATHOUSE_UC_CREDENTIAL: 'cred', BOATHOUSE_DATA_ROOT: root, BOATHOUSE_MACHINE_ID: 'chaos-real', ...env },
  })
  return { pid: c.pid!, kill: () => { try { process.kill(c.pid!, 'SIGKILL') } catch { /* gone */ } } }
}

/** Data root + a spawn whose shell and its sleeping grandchild (same process group) record their pids; returns what is needed to assert and to clean up. */
async function orphanRig(env1: Record<string, string> = {}) {
  const root = tmp()
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ localToolPermission: 'always', localRoot: root }))
  const s = new Stub()
  await s.start()
  const work = tmp() // the data root itself is a denied location for spawns
  const pf = join(work, 'pids'), gf = join(work, 'gpid')
  s.queue.push(spawnFrame('sp1', work, `echo $$ >> ${pf}; sleep 300 & echo $! > ${gf}; wait`))
  const d1 = realDaemon(s, root, env1)
  const pids = () => ({ child: existsSync(pf) ? Number(readFileSync(pf, 'utf8').split('\n')[0]) : 0, grand: existsSync(gf) ? Number(readFileSync(gf, 'utf8')) : 0 })
  const ds = [d1]
  const cleanup = async () => {
    for (const d of ds) d.kill()
    const p = pids()
    for (const pid of [p.child, p.grand]) if (pid) try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
    await s.stop()
  }
  return { root, s, d1, pids, pf, cleanup, restart: (env: Record<string, string> = {}) => { const d = realDaemon(s, root, env); ds.push(d); return d } }
}

test('SIGKILLed daemon: the watchdog kills the child group; the restarted daemon reports nothing stale and nothing runs twice', async () => {
  const r = await orphanRig()
  try {
    await until(() => r.s.hellos > 0 && r.s.watchers.length > 0, 30_000)
    r.s.notify()
    await until(() => r.s.frames.some((f) => f.requestId === 'sp1' && f.type === 'control' && f.event === 'started'), 15_000)
    await until(() => r.pids().child > 0 && r.pids().grand > 0)
    const { child, grand } = r.pids()
    assert.ok(alive(child) && alive(grand))
    r.d1.kill()
    await until(() => !alive(child) && !alive(grand), 8000)
    r.restart()
    await until(() => r.s.hellos >= 2, 30_000)
    const h = r.s.helloBodies.at(-1)!
    assert.deepEqual(h.liveSpawns, [], 'no stale live spawn')
    assert.equal(h.reapedSpawns, undefined, 'the watchdog already did it: nothing for the boot reconcile to reap')
    await sleepMs(1500)
    assert.equal(readFileSync(r.pf, 'utf8').trim().split('\n').length, 1, 'no second exec')
    assert.equal(r.s.frames.filter((f) => f.requestId === 'sp1' && f.type === 'control' && f.event === 'started').length, 1)
  } finally { await r.cleanup() }
})

test('SIGKILLed between intent and pid record: the restarted daemon finds the child by its env marker and kills it', { skip: process.platform !== 'linux' }, async () => {
  const r = await orphanRig({ BOATHOUSE_TEST_STALL_BEFORE_PID_MS: '20000' }) // the daemon sits between spawn() and the pid record
  try {
    await until(() => r.s.hellos > 0 && r.s.watchers.length > 0, 30_000)
    r.s.notify()
    await until(() => r.pids().child > 0 && r.pids().grand > 0, 15_000)
    const { child, grand } = r.pids()
    r.d1.kill()
    await sleepMs(1000)
    assert.ok(alive(child) && alive(grand), 'nobody tracks it: it survived the daemon (this is the gap)')
    r.restart()
    await until(() => r.s.hellos >= 2, 30_000)
    assert.ok(!alive(child) && !alive(grand), 'no process carrying the marker survives')
    const h = r.s.helloBodies.at(-1)!
    assert.deepEqual(h.reapedSpawns, ['sp1']); assert.deepEqual(h.liveSpawns, [])
    assert.equal(readFileSync(r.pf, 'utf8').trim().split('\n').length, 1, 'no second exec')
  } finally { await r.cleanup() }
})

test('watchdog disabled: the restarted daemon\'s boot reconcile kills the surviving orphan and reports reapedSpawns', async () => {
  const r = await orphanRig({ BOATHOUSE_DAEMON_NO_WATCHDOG: '1' })
  try {
    await until(() => r.s.hellos > 0 && r.s.watchers.length > 0, 30_000)
    r.s.notify()
    await until(() => r.s.frames.some((f) => f.requestId === 'sp1' && f.type === 'control' && f.event === 'started'), 15_000)
    await until(() => r.pids().child > 0 && r.pids().grand > 0)
    const { child, grand } = r.pids()
    r.d1.kill()
    await sleepMs(1000)
    assert.ok(alive(child) && alive(grand), 'without the watchdog the children outlive the daemon')
    r.restart({ BOATHOUSE_DAEMON_NO_WATCHDOG: '1' })
    await until(() => r.s.hellos >= 2, 30_000)
    await until(() => !alive(child), 5000)
    await until(() => !alive(grand), 5000) // same group as the shell
    const h = r.s.helloBodies.at(-1)!
    assert.deepEqual(h.reapedSpawns, ['sp1']); assert.deepEqual(h.liveSpawns, [], 'a reaped orphan is not live')
    assert.equal(readFileSync(r.pf, 'utf8').trim().split('\n').length, 1, 'no second exec')
  } finally { await r.cleanup() }
})

test('pid reuse: a registry record whose pid now belongs to an unrelated process never signals it', async () => {
  const r = await orphanRig({ BOATHOUSE_DAEMON_NO_WATCHDOG: '1' })
  const reuser = spawnProc('sleep', ['300'], { detached: true, stdio: 'ignore' }) // the unrelated process that "got the pid"
  try {
    await until(() => r.s.hellos > 0 && r.s.watchers.length > 0, 30_000)
    r.s.notify()
    await until(() => r.s.frames.some((f) => f.requestId === 'sp1' && f.type === 'control' && f.event === 'started'), 15_000)
    await until(() => r.pids().child > 0)
    const real = r.pids().child
    r.d1.kill()
    const file = join(r.root, 'spawn-registry.jsonl')
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    const p = lines.find((l) => l.k === 'p')
    assert.ok(p, 'pid record written')
    p.pid = reuser.pid; p.pgid = reuser.pid // the old child's pid, now "reused" (identity stays the old child's)
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
    r.restart({ BOATHOUSE_DAEMON_NO_WATCHDOG: '1' })
    await until(() => r.s.hellos >= 2, 30_000)
    assert.ok(alive(reuser.pid!), 'the unrelated process was not touched')
    assert.equal(r.s.helloBodies.at(-1)!.reapedSpawns, undefined)
    assert.ok(alive(real), 'and the tampered record no longer points at the real orphan either (cleanup below kills it)')
  } finally { try { process.kill(reuser.pid!, 'SIGKILL') } catch { /* gone */ }; await r.cleanup() }
})
