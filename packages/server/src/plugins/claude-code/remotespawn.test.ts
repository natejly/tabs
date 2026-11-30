import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import type { RemoteSpawnOpts } from '../../bridge-spawn.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { init, installFake, newRec, say, done, setup } from './fakesdk.js'
import { mem } from './memory.js'
import { Hono } from 'hono'
import { machineRoutes } from './routes.machines.js'
import { remote, remoteSpawnOptions } from './remotespawn.js'
import { create, startSession, stop } from './runner.js'
import { sessions, type Rec } from './store.js'

const sdk = (over: Partial<SpawnOptions> = {}): SpawnOptions => ({ command: '/srv/node_modules/claude-agent-sdk-linux-x64/claude', args: ['--output-format', 'stream-json', '--verbose'], cwd: '/Users/nate/proj', env: { PATH: '/srv/bin', HOME: '/home/srv', CLAUDE_CONFIG_DIR: '/srv/.claude', ANTHROPIC_API_KEY: 'sk-x', BOATHOUSE_SESSION: 's', CLAUDE_AGENT_SDK_VERSION: '0.3', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', GONE: undefined }, signal: new AbortController().signal, ...over })
const x = { machineId: 'mac', authorizedBy: 'approval' as const }

test('the SDK spawn becomes the target computer\'s own claude, with no server path or secret', () => {
  const o = remoteSpawnOptions(sdk(), x)
  assert.deepEqual([o.machineId, o.command, o.lookup, o.cwd, o.authorizedBy], ['mac', 'claude', true, '/Users/nate/proj', 'approval'])
  assert.deepEqual(o.args, ['--output-format', 'stream-json', '--verbose'])
  assert.deepEqual(o.env, { CLAUDE_AGENT_SDK_VERSION: '0.3', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' })
  assert.ok(o.signal)
})

test('a node + cli.js launch drops the server\'s script', () => {
  const o = remoteSpawnOptions(sdk({ command: '/usr/bin/node', args: ['/srv/node_modules/sdk/cli.js', '--verbose'] }), x)
  assert.deepEqual([o.command, o.args], ['claude', ['--verbose']])
  assert.deepEqual(remoteSpawnOptions(sdk({ command: 'node', args: ['--flag'] }), x).args, ['--flag']) // not a script: kept
})

test('a session on a paired Mac spawns through the bridge stream with its cwd on the Mac', async () => {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  const cwd = '/Users/nate/proj' // does not exist on this server
  setup(ctx, cwd, { repos: [{ id: 'r1', label: 'Repo', path: cwd, base: 'origin/main', machineId: 'mac' }] })
  ctx.bridge.hello('mac', { label: 'Nate MacBook Pro', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'darwin' }, false)
  const frames: RequestFrame[] = []
  ctx.bridge.request = (async (f: RequestFrame) => { // `test -d` on the Mac says yes
    frames.push(f)
    return { type: 'control', requestId: (f as { requestId: string }).requestId, event: 'exit', exitCode: 0 } as ResponseFrame
  }) as never
  const fake = installFake([[init(), say('hi'), done()]])
  const spawned: RemoteSpawnOpts[] = []
  const origSpawn = remote.spawn
  remote.spawn = ((_b: unknown, o: RemoteSpawnOpts) => { spawned.push(o); return {} }) as never
  const origLevel = mem.level
  mem.level = () => 50
  const agentId = ctx.agents.ensureMain().id
  try {
    ctx.settings.put({ plugins: { 'claude-code': { cliPath: '/srv/my/claude' } } } as never, 'owner')
    await assert.rejects(create(ctx, { agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'p', machineId: 'mac', scratch: true }), /scratch folder lives on the server/)
    await assert.rejects(create(ctx, { agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'p', machineId: 'mac', worktree: 'new' }), /worktree is made on the server/)
    const rec = await create(ctx, { agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'do it', machineId: 'mac', worktree: 'none' }) as Rec
    assert.equal(rec.machineId, 'mac')
    assert.equal(rec.remote, true)
    assert.equal(rec.cwd, cwd)
    assert.ok(frames.some((f) => f.type === 'exec' && f.command === `test -d '${cwd}'`), 'the folder was checked on the Mac')
    await waitFor(() => fake.fakes.length === 1)
    const o = fake.fakes[0]!.options as Record<string, unknown>
    assert.equal(o.cwd, cwd)
    assert.equal(o.pathToClaudeCodeExecutable, undefined) // the server's cliPath and binary never apply
    assert.equal(o.mcpServers, undefined)
    assert.equal((o.extraArgs as Record<string, unknown> | undefined)?.['mcp-config'], undefined)
    assert.deepEqual(Object.keys(o.env as object), ['CLAUDE_CODE_DISABLE_BACKGROUND_TASKS']) // nothing of the server's env
    const spawn = o.spawnClaudeCodeProcess as (s: SpawnOptions) => unknown
    spawn(sdk())
    assert.equal(spawned.length, 1)
    assert.deepEqual([spawned[0]!.machineId, spawned[0]!.command, spawned[0]!.cwd, spawned[0]!.authorizedBy], ['mac', 'claude', cwd, 'approval'])
    assert.ok(!('PATH' in spawned[0]!.env))
    assert.equal(sessions(ctx).get(rec.id)?.state === 'failed', false) // never "Folder not found" for a folder that is on the Mac
    // a Bot-made start is gated as a standing, not an approved, shell action
    const b = await create(ctx, { agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'bot', machineId: 'mac', worktree: 'none', confirm: true }) as Rec
    assert.equal(b.machineId, 'mac')
    await waitFor(() => fake.fakes.length === 2)
    ;(fake.fakes[1]!.options as { spawnClaudeCodeProcess: (s: SpawnOptions) => unknown }).spawnClaudeCodeProcess(sdk())
    assert.equal(spawned[1]!.authorizedBy, 'standing')
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    remote.spawn = origSpawn
    fake.restore()
    mem.level = origLevel
    cleanup()
  }
})

test('a session whose folder is on the server never touches the stream', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root)
  const fake = installFake([[init(), say('hi'), done()]])
  const origLevel = mem.level
  mem.level = () => 50
  try {
    const r = newRec(ctx.agents.ensureMain().id, root, { origin: 'user' })
    await startSession(ctx, r)
    await waitFor(() => fake.fakes.length === 1)
    assert.equal((fake.fakes[0]!.options as { spawnClaudeCodeProcess?: unknown }).spawnClaudeCodeProcess, undefined)
    assert.equal(r.remote, undefined)
  } finally { await stop(ctx, ctx.agents.ensureMain().id).catch(() => {}); fake.restore(); mem.level = origLevel; cleanup() }
})

test('server-disk session routes answer a remote session plainly instead of failing in git', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = new Hono()
    machineRoutes(app, ctx)
    app.get('/api/claude-code/sessions/:id/diff', (c) => c.json({ files: [] }))
    app.get('/api/claude-code/sessions/:id/events', (c) => c.json({ events: [] }))
    const me = ctx.agents.ensureMain().id
    sessions(ctx).put(newRec(me, '/Users/nate/proj', { id: 'far', machineId: 'mac', remote: true }))
    sessions(ctx).put(newRec(me, '/tmp', { id: 'near' }))
    const far = await app.request('/api/claude-code/sessions/far/diff')
    assert.equal(far.status, 409)
    assert.match(((await far.json()) as { message: string }).message, /another computer/)
    assert.equal((await app.request('/api/claude-code/sessions/near/diff')).status, 200)
    assert.equal((await app.request('/api/claude-code/sessions/far/events')).status, 200) // the log is the server's own
  } finally { cleanup() }
})
