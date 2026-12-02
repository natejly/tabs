import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { createMesh } from '../../../../daemon/src/mesh.js'
import { bridgeRoutes } from '../../bridge.js'
import type { RemoteSpawnOpts } from '../../bridge-spawn.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { done, init, installFake, say, setup } from './fakesdk.js'
import { listCodeMachines } from './machines.js'
import { mem } from './memory.js'
import { remote } from './remotespawn.js'
import { create, stop } from './runner.js'
import { sessions, type Rec } from './store.js'

/** One real server's /uc routes on a throwaway port. */
async function up(ctx: Ctx) {
  const app = new Hono().route('/uc', bridgeRoutes(ctx.bridge))
  const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => s.once('listening', r))
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { (s as unknown as { closeAllConnections(): void }).closeAllConnections(); s.close() } }
}
const root = realpathSync(mkdtempSync(join(tmpdir(), 'gb-mesh-e2e-')))

test('two servers, one daemon: server B starts a coding session on the daemon\'s computer; A keeps working beside it', async () => {
  const A = makeCtx(new FakeClaude([])), B = makeCtx(new FakeClaude([]))
  const [sa, sb] = [await up(A.ctx), await up(B.ctx)]
  const daemon = createMesh({
    machineId: 'box', log: () => {},
    hello: () => ({ label: 'sliger-ubuntu', localRoot: root, supervised: false, localToolPermission: 'always', platform: 'linux', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } }),
    getSettings: () => ({ localToolPermission: 'always', localRoot: root }),
    transport: { safetyPollMs: 100, minBackoffMs: 30, maxBackoffMs: 60 },
    executor: { undoRoot: join(root, 'undo'), deny: { home: root, dataRoot: join(root, '.bh') } },
  })
  // A is the daemon's home server (minted by its owner on loopback); B only knows it as a paired computer.
  daemon.sync([
    { url: sa.url, mint: async () => A.ctx.bridge.mintCredential('box', 'sliger-ubuntu', true) },
    { url: sb.url, mint: async () => B.ctx.bridge.mintCredential('box', 'sliger-ubuntu', false) },
  ])
  const fake = installFake([[init(), say('hi'), done()]])
  const origLevel = mem.level, origSpawn = remote.spawn
  mem.level = () => 50
  const ran: RemoteSpawnOpts[] = []
  let childOut = ''
  // The fake claude binary: the session's `claude` becomes this node script on the daemon's computer, over the real HTTP path.
  remote.spawn = ((b: Ctx['bridge'], o: RemoteSpawnOpts) => {
    ran.push(o)
    const p = origSpawn(b, { ...o, command: process.execPath, args: ['-e', 'console.log("claude-on-" + (require("os").hostname().length > 0))'], lookup: false, env: { PATH: process.env.PATH } })
    void (async () => { for await (const c of p.stdout) childOut += c })()
    return p
  }) as never
  try {
    await waitFor(() => A.ctx.bridge.listMachines().some((m) => m.machineId === 'box' && m.online) && B.ctx.bridge.listMachines().some((m) => m.machineId === 'box' && m.online), 8000)

    // Server B: the daemon's computer is a normal pickable machine, not B's home, and B's own server stays the default.
    const bm = listCodeMachines(B.ctx)
    const row = bm.machines.find((m) => m.id === 'box')!
    assert.deepEqual([row.label, row.platform, row.server, row.online, row.canRun], ['sliger-ubuntu', 'linux', false, true, true])
    assert.ok(bm.machines.some((m) => m.server && m.id !== 'box'), 'B still lists itself')
    assert.equal(B.ctx.bridge.isHome('box'), false)
    assert.equal(B.ctx.bridge.resolveCommands(B.ctx.bridge.listMachines().find((m) => m.machineId === 'box')!).setting, 'own', 'a newly joined computer defaults to own')
    // Server A: the same daemon is its home.
    assert.equal(A.ctx.bridge.isHome('box'), true)
    assert.equal(listCodeMachines(A.ctx).machines.find((m) => m.id === 'box')!.server, true)

    // Start a session from B on the daemon's computer.
    setup(B.ctx, root, { repos: [{ id: 'r1', label: 'Repo', path: root, base: 'origin/main', machineId: 'box' }] })
    const rec = await create(B.ctx, { agentId: B.ctx.agents.ensureMain().id, source: 'user', origin: 'user', repoId: 'r1', prompt: 'do it', machineId: 'box', worktree: 'none' }) as Rec
    assert.equal(rec.machineId, 'box'); assert.equal(rec.remote, true); assert.equal(rec.cwd, root)
    await waitFor(() => fake.fakes.length === 1)
    const spawn = (fake.fakes[0]!.options as { spawnClaudeCodeProcess: (s: unknown) => { exitCode: number | null; once(e: 'exit', cb: () => void): void } }).spawnClaudeCodeProcess
    const p = spawn({ command: 'claude', args: [], cwd: root, env: {}, signal: new AbortController().signal })
    await new Promise<void>((r) => p.once('exit', () => r()))
    assert.equal(p.exitCode, 0)
    assert.match(childOut, /claude-on-true/, 'the process ran on the daemon\'s computer and its stdout came back through B')
    assert.equal(ran[0]!.machineId, 'box')

    // Meanwhile A drives the same daemon too (independent connection, independent executor).
    const out = await A.ctx.bridge.request({ type: 'exec', requestId: 'a1', kind: 'shell', command: 'echo from-a', timeoutSec: 10, authorizedBy: 'standing' }, { timeoutMs: 10_000, machineId: 'box' })
    assert.deepEqual([out.type, (out as { exitCode?: number }).exitCode], ['control', 0])
  } finally {
    for (const s of sessions(B.ctx).list()) await stop(B.ctx, s.id).catch(() => {})
    remote.spawn = origSpawn; mem.level = origLevel; fake.restore()
    await daemon.close(); sa.close(); sb.close(); A.cleanup(); B.cleanup()
  }
})
