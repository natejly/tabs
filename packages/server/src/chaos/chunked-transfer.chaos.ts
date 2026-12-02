// A 20 MB file in BOTH directions through a 2 MB/s throttled TCP proxy that is cut at ~45%: the REAL daemon (main.ts as a child process, own data
// root and port) against the real Bridge + /uc routes. The transfer must resume from what the daemon / server already holds, not restart.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { CHUNKED_TRANSFER } from '@boathouse/protocol'
import { Bridge, bridgeRoutes } from '../bridge.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { ThrottleProxy } from './throttle-proxy.js'

const daemonDir = join(dirname(fileURLToPath(import.meta.url)), '../../../daemon')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (fn: () => unknown, ms: number, what: string) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error(`timeout: ${what}`); await sleep(25) } }
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const SIZE = 20 * 1024 * 1024
const RATE = 2 * 1024 * 1024

async function rig() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const bridge = new Bridge(ctx.db, ctx.hub, { onlineMs: 5000, offlineCheckMs: 200 })
  const app = new Hono(); app.route('/uc', bridgeRoutes(bridge))
  const srv = serve({ fetch: (r: Request) => app.fetch(r), port: 0, hostname: '127.0.0.1' })
  await sleep(50)
  const proxy = await new ThrottleProxy((srv.address() as { port: number }).port, RATE).start()
  const machineId = 'chaos-xfer'
  const cred = bridge.mintCredential(machineId, 'chaos')
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'bh-xfer-data-')))
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'bh-xfer-work-'))) // localRoot: the data root itself is a denied path
  writeFileSync(join(dataRoot, 'settings.json'), JSON.stringify({ localToolPermission: 'always', localRoot: work }))
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: daemonDir, stdio: 'ignore', env: { ...process.env, BOATHOUSE_SERVER_URL: proxy.url, BOATHOUSE_UC_CREDENTIAL: cred, BOATHOUSE_DATA_ROOT: dataRoot, BOATHOUSE_MACHINE_ID: machineId } })
  await until(() => bridge.machines.get(machineId)?.caps?.includes(CHUNKED_TRANSFER), 30_000, 'daemon hello with the chunked-transfer flag')
  return { bridge, proxy, machineId, work, done: async () => { try { child.kill('SIGKILL') } catch { /* gone */ }; await proxy.stop(); (srv as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); srv.close(); cleanup() } }
}

/** Cut every socket once `bulk()` passes 45% of the file's wire size; returns what crossed the wire after the cut. */
function cutAt45(r: Awaited<ReturnType<typeof rig>>, bulk: () => number) {
  const wire = SIZE * 4 / 3
  const st = { cutAt: 0, after: () => bulk() - st.cutAt, cut: false }
  const t = setInterval(() => { if (!st.cut && bulk() > wire * 0.45) { st.cut = true; st.cutAt = bulk(); r.proxy.drop() } }, 10)
  return { st, stop: () => clearInterval(t) }
}

test('20 MB upload through a 2 MB/s proxy cut at ~45%: resumes from the daemon\'s offset, identical sha256', { timeout: 180_000 }, async () => {
  const r = await rig()
  try {
    const body = randomBytes(SIZE), target = join(r.work, 'up/big.bin')
    const cut = cutAt45(r, () => r.proxy.down) // the file travels in poll answers: server -> daemon
    const offsets: { offset: number; length: number; cut: boolean }[] = []
    const t0 = Date.now()
    const res = await r.bridge.uploadFile(r.machineId, target, body, 'approval', { onChunk: (c) => offsets.push({ ...c, cut: cut.st.cut }) })
    cut.stop()
    assert.equal(res.type, 'file')
    assert.equal(sha(readFileSync(target)), sha(body))
    assert.ok(cut.st.cut, 'the link was cut')
    const sentAfter = offsets.filter((o) => o.cut).reduce((n, o) => n + o.length, 0)
    const total = offsets.reduce((n, o) => n + o.length, 0)
    console.log(`CHUNKED upload: ${Date.now() - t0} ms, wire after cut ${cut.st.after()} of ${Math.round(SIZE * 4 / 3)} bytes, chunk bytes after cut ${sentAfter} of ${SIZE}, chunk bytes total ${total}`)
    assert.ok(sentAfter < SIZE * 0.75, `resumed, not restarted: ${sentAfter} chunk bytes sent after the cut`)
    assert.ok(cut.st.after() < SIZE * 4 / 3 * 0.75)
    assert.equal(offsets.filter((o) => o.cut && o.offset === 0).length, 0, 'no chunk at offset 0 after the cut')
  } finally { await r.done() }
})

test('20 MB read through a 2 MB/s proxy cut at ~45%: re-requests from the assembled offset, identical sha256', { timeout: 180_000 }, async () => {
  const r = await rig()
  try {
    const body = randomBytes(SIZE), target = join(r.work, 'down.bin')
    writeFileSync(target, body)
    const cut = cutAt45(r, () => r.proxy.up) // the file travels in submits: daemon -> server
    const offsets: { offset: number; length: number; cut: boolean }[] = []
    const t0 = Date.now()
    const got = await r.bridge.readFile(r.machineId, target, 'approval', { onChunk: (c) => offsets.push({ ...c, cut: cut.st.cut }) })
    cut.stop()
    assert.equal(sha(got), sha(body))
    assert.ok(cut.st.cut, 'the link was cut')
    console.log(`CHUNKED read: ${Date.now() - t0} ms, wire after cut ${cut.st.after()} of ${Math.round(SIZE * 4 / 3)} bytes`)
    assert.ok(cut.st.after() < SIZE * 4 / 3 * 0.75, `resumed, not restarted: ${cut.st.after()} bytes crossed after the cut`)
    assert.equal(offsets.filter((o) => o.cut && o.offset === 0).length, 0, 'no request at offset 0 after the cut')
  } finally { await r.done() }
})
