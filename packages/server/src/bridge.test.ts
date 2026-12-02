import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { RequestFrame, ResponseFrame, UcHelloRequest } from '@boathouse/protocol'
import { ensureToken } from './config.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

/** Minimal daemon: hello, hold the watch SSE, poll on notify, execute fake commands, submit frames. */
async function runFakeDaemon(base: string, ownerToken: string, signal: AbortSignal) {
  const machineId = 'm-test'
  const post = async (path: string, body: unknown, headers: Record<string, string>) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    assert.equal(r.status, 200, `${path} -> ${r.status}`)
    return r.json() as Promise<any>
  }
  const { credential } = await post('/api/uc/credential', { machineId, label: 'Test Mac' }, { authorization: `Bearer ${ownerToken}` })
  const h = { authorization: `Bearer ${credential}`, 'x-machine-id': machineId }
  const hello: UcHelloRequest = {
    label: 'Test Mac', localRoot: '/tmp', supervised: false, localToolPermission: 'always',
    capabilities: { app: true, shell: true, read: true, ls: true, upload: true, download: true },
  }
  await post('/uc/hello', hello, h)

  const events: string[] = []
  const executed: RequestFrame[] = []
  let acks: string[] = []
  const pollOnce = async () => {
    const { requests } = await post('/uc/poll', { ackIds: acks, limit: 10 }, h)
    acks = []
    for (const { id, frame } of requests as { id: string; frame: RequestFrame }[]) {
      acks.push(id)
      if (frame.type !== 'exec') continue
      executed.push(frame)
      const rid = frame.requestId
      const frames: ResponseFrame[] = [
        { type: 'control', requestId: rid, event: 'started' },
        { type: 'client', requestId: rid, stream: 'stdout', chunk: 'hello from the ' },
        { type: 'client', requestId: rid, stream: 'stdout', chunk: 'fake mac\n' },
        { type: 'control', requestId: rid, event: 'exit', exitCode: 0 },
      ]
      await post('/uc/submit', { frames }, h)
    }
  }

  const res = await fetch(base + '/uc/watch', { headers: h, signal })
  assert.equal(res.status, 200)
  const reader = res.body!.getReader()
  const dec = new TextDecoder()
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        const chunk = dec.decode(value)
        for (const m of chunk.matchAll(/^event: (\w+)$/gm)) {
          events.push(m[1])
          if (m[1] === 'notify') await pollOnce()
        }
      }
    } catch {
      /* aborted at the end of the test */
    }
  })()
  await waitFor(() => events.includes('connected'))
  return { events, executed }
}

test('bridge: fake daemon completes a host_shell call end to end through the agent loop', async () => {
  const claude = new FakeClaude([[toolUse('h1', 'host_shell', { command: 'echo hello' })], [text('The Mac says hello.')]])
  const { ctx, root, cleanup } = makeCtx(claude)
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const stop = new AbortController()
  try {
    // auth: owner endpoints reject missing/wrong tokens; daemon endpoints reject the owner token
    assert.equal((await fetch(base + '/api/agents')).status, 401)
    assert.equal((await fetch(base + '/api/agents', { headers: { authorization: 'Bearer nope' } })).status, 401)
    assert.equal((await fetch(base + '/uc/poll', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-machine-id': 'm-test' } })).status, 401)
    assert.equal((await fetch(base + '/health')).status, 200)

    // No machine yet -> `mac` is unavailable: its tools are not offered, so the call is refused
    const main = ctx.agents.ensureMain()
    ctx.settings.put({ approvalModes: { host_shell: 'always-allow' } }, 'owner')
    const noMachine = new FakeClaude([[toolUse('h0', 'host_shell', { command: 'x' })], [text('ok')]])
    ctx.claude = noMachine
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'pre', text: 'try' })
    await ctx.loop.idle(main.id)
    const failed = ctx.tx.page(main.id).find((e) => e.body.kind === 'tool_call')!.body
    assert.equal(failed.kind === 'tool_call' && failed.status, 'error')
    assert.match(failed.kind === 'tool_call' ? (failed.output ?? '') : '', /host_shell is unavailable right now: .*needs connecting/)

    // With a daemon connected
    ctx.claude = claude
    const daemon = await runFakeDaemon(base, token, stop.signal)
    assert.equal((await (await fetch(base + '/api/machines', { headers: { authorization: `Bearer ${token}` } })).json() as any[])[0].label, 'Test Mac')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'go', text: 'say hello on my mac' })
    await ctx.loop.idle(main.id)

    assert.equal(daemon.executed.length, 1)
    const frame = daemon.executed[0]
    assert.equal(frame.type === 'exec' && frame.command, 'echo hello')
    assert.equal(frame.type === 'exec' && frame.authorizedBy, 'standing')
    assert.equal(frame.type === 'exec' && frame.shell, 'zsh')
    assert.ok(daemon.events.includes('notify'))

    const tool = ctx.tx.page(main.id).filter((e) => e.body.kind === 'tool_call').at(-1)!.body
    assert.equal(tool.kind === 'tool_call' && tool.status, 'done')
    assert.equal(tool.kind === 'tool_call' && tool.output, 'hello from the fake mac\n\n[exit code: 0]')
    const result = JSON.stringify(claude.calls[1].messages.at(-1))
    assert.match(result, /hello from the fake mac/)
    assert.equal(ctx.tx.page(main.id).at(-1)!.body.kind, 'assistant_text')
  } finally {
    stop.abort()
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})

const hello = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string, label: string, home = false) =>
  ctx.bridge.hello(id, { label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, home)
const age = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string, ms: number) => ctx.bridge.machines.put({ ...ctx.bridge.machines.get(id)!, lastSeen: Date.now() - ms })

test('bridge: connectedMachine prefers the named machine, then home, then the most recent', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  hello(ctx, 'home', 'Home Mac', true)
  hello(ctx, 'work', 'Work PC')
  age(ctx, 'home', 5000) // work is newer
  assert.equal(ctx.bridge.connectedMachine()!.machineId, 'home')
  assert.equal(ctx.bridge.connectedMachine('work')!.machineId, 'work')
  assert.equal(ctx.bridge.connectedMachine('gone')!.machineId, 'home')
  age(ctx, 'home', 60_000) // home offline -> most recent connected
  assert.equal(ctx.bridge.connectedMachine()!.machineId, 'work')
  // request pinned to an offline machine rejects instead of picking another
  await assert.rejects(ctx.bridge.request({ type: 'read', requestId: 'r', path: '/x', authorizedBy: 'approval' }, { timeoutMs: 100, machineId: 'home' }), /offline or not responding/)
  cleanup()
})

test('bridge: resolveBox - per-Bot beats global, offline box falls back, nothing connected is undefined', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = ctx.agents.ensureMain()
  assert.equal(ctx.bridge.resolveBox(agent, { agentBox: null }), undefined)
  hello(ctx, 'home', 'Home Mac', true)
  hello(ctx, 'a', 'Box A')
  hello(ctx, 'b', 'Box B')
  assert.deepEqual([ctx.bridge.resolveBox(agent, { agentBox: null })!.machine.machineId, ctx.bridge.resolveBox(agent, { agentBox: null })!.fallbackFrom], ['home', undefined])
  assert.equal(ctx.bridge.resolveBox(agent, { agentBox: 'a' })!.machine.machineId, 'a')
  assert.equal(ctx.bridge.resolveBox({ ...agent, agentBox: 'b' }, { agentBox: 'a' })!.machine.machineId, 'b')
  age(ctx, 'a', 60_000)
  const r = ctx.bridge.resolveBox(agent, { agentBox: 'a' })!
  assert.deepEqual([r.machine.machineId, r.fallbackFrom?.label], ['home', 'Box A'])
  assert.deepEqual(ctx.bridge.resolveBox(agent, { agentBox: 'unknown' })!.fallbackFrom, { machineId: 'unknown', label: 'an unpaired computer' })
  cleanup()
})

test('a tool of an enabled app that needs reconnecting says so instead of "not enabled"', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[toolUse('g1', 'mail_search', { q: 'x' })], [text('ok')]]))
  try {
    const main = ctx.agents.ensureMain()
    ctx.plugins.register({
      id: 'mcp:mailx', name: 'Mailx', icon: 'mail', version: '1', description: 'mail', hot: [], outbound: [], defaultEnabled: false,
      status: () => ({ state: 'needs_connection', hint: 'Both accounts need reconnecting' }),
      tools: [{ name: 'mail_search', description: 's', properties: {}, required: [], summary: () => 'Search', run: async () => 'x' }],
    })
    ctx.agents.update(main.id, { plugins: [...main.plugins!, 'mcp:mailx'] })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
    await ctx.loop.idle(main.id)
    const b = ctx.tx.toolCall('g1')!.body as { status: string; output?: string }
    assert.equal(b.status, 'error')
    assert.equal(b.output, 'mail_search is unavailable right now: Mailx needs connecting. It is still enabled for you, so do not say it was disabled. The owner has been shown a Connect card for Mailx in the chat. Say one short line pointing at it; do not paste links or setup steps. This is not a permission denial.') // the card carries the hint; no link
  } finally {
    cleanup()
  }
})

test('the credential and machines routes refuse a missing or wrong owner token', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const body = JSON.stringify({ machineId: 'm-x', label: 'x' })
  try {
    for (const headers of [{}, { authorization: 'Bearer nope' }] as Record<string, string>[]) {
      assert.equal((await fetch(base + '/api/uc/credential', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })).status, 401)
      assert.equal((await fetch(base + '/api/machines', { headers })).status, 401)
    }
    assert.equal((await fetch(base + '/api/uc/credential', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${ensureToken(root)}` }, body })).status, 200)
  } finally { server.close(); cleanup() }
})

const helloP = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string, label: string, platform: 'darwin' | 'linux', o: { home?: boolean; capabilities?: Record<string, boolean> } = {}) =>
  ctx.bridge.hello(id, { label, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: (o.capabilities ?? { shell: true }) as unknown as UcHelloRequest['capabilities'], platform }, o.home ?? false)

test('bridge: hello stores capabilities', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  helloP(ctx, 'm', 'Mac', 'darwin', { capabilities: { shell: true, chrome: true } })
  assert.equal(ctx.bridge.listMachines()[0].capabilities?.chrome, true)
  cleanup()
})

test('bridge: machineFor picks by platform, not home', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  helloP(ctx, 'srv', 'Server', 'linux', { home: true })
  helloP(ctx, 'mac', 'Mac', 'darwin')
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' })?.machineId, 'mac')
  assert.equal(ctx.bridge.machineFor({ platform: 'linux' })?.machineId, 'srv')
  assert.equal(ctx.bridge.machineFor({ platform: 'win32' }), undefined)
  cleanup()
})

test('bridge: machineFor honours preferred, then home, then recency', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  helloP(ctx, 'a', 'A', 'darwin')
  helloP(ctx, 'b', 'B', 'darwin')
  helloP(ctx, 'h', 'H', 'darwin', { home: true })
  age(ctx, 'h', 5000)
  age(ctx, 'a', 2000) // b is newest
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' }, 'a')?.machineId, 'a')
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' })?.machineId, 'h')
  ctx.bridge.machines.put({ ...ctx.bridge.machines.get('h')!, home: undefined })
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' })?.machineId, 'b')
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' }, 'gone')?.machineId, 'b')
  cleanup()
})

test('bridge: machineFor skips offline machines', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  helloP(ctx, 'mac', 'Mac', 'darwin')
  age(ctx, 'mac', 60_000)
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' }), undefined)
  assert.equal(ctx.bridge.machineFor({ platform: 'darwin' }, 'mac'), undefined)
  cleanup()
})

test('bridge: an old daemon with no capabilities matches a capability on darwin only', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const old = (id: string, platform: 'darwin' | 'linux') =>
    ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', platform } as unknown as UcHelloRequest)
  old('oldmac', 'darwin')
  old('oldlinux', 'linux')
  assert.equal(ctx.bridge.machineFor({ capability: 'chrome' })?.machineId, 'oldmac')
  age(ctx, 'oldmac', 60_000)
  assert.equal(ctx.bridge.machineFor({ capability: 'chrome' }), undefined)
  // a daemon that advertises capabilities is taken at its word
  helloP(ctx, 'newmac', 'New', 'darwin', { capabilities: { shell: true } })
  assert.equal(ctx.bridge.machineFor({ capability: 'imsg' }), undefined)
  cleanup()
})

test('bridge: setSecrets survives a hello and is cleared by revokeCredential', () => {
  const audits: [string, unknown][] = []
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const bridge = ctx.bridge as unknown as { opts: { audit?: (k: string, a: unknown, d: unknown) => void } }
  const prev = bridge.opts.audit
  bridge.opts.audit = (k, a, d) => { audits.push([k, d]); prev?.(k, a, d) }
  helloP(ctx, 'box', 'Box', 'linux')
  assert.equal(ctx.bridge.canReceiveSecrets(ctx.bridge.listMachines()[0]), false)
  ctx.bridge.setSecrets('box', true)
  assert.deepEqual(audits.find(([k]) => k === 'machine_secrets')?.[1], { machineId: 'box', on: true })
  assert.equal(helloP(ctx, 'box', 'Box', 'linux').secrets, true) // a reconnect keeps it
  assert.equal(ctx.bridge.canReceiveSecrets(ctx.bridge.machines.get('box')!), true)
  ctx.bridge.revokeCredential('box')
  assert.equal(helloP(ctx, 'box', 'Box', 'linux').secrets, undefined)
  assert.equal(ctx.bridge.canReceiveSecrets(ctx.bridge.machines.get('box')!), false)
  assert.equal(ctx.bridge.canReceiveSecrets({ home: true } as never), true) // home implies it
  cleanup()
})

test('bridge: a submit batch resent after a daemon timeout delivers each frame once; a new daemon stream starts fresh', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  helloP(ctx, 'm', 'Mac', 'darwin')
  const got: string[] = []
  const p = ctx.bridge.request(
    { type: 'exec', requestId: 'r1', kind: 'shell', command: 'x', timeoutSec: 5, authorizedBy: 'standing' },
    { machineId: 'm', timeoutMs: 5000, onFrame: (f) => { if (f.type === 'client') got.push(f.chunk) } },
  )
  const out = (chunk: string) => ({ type: 'client', requestId: 'r1', stream: 'stdout', chunk }) as ResponseFrame
  ctx.bridge.submit('m', [out('a'), out('b')], { stream: 's1', seq: 0 })
  ctx.bridge.submit('m', [out('a'), out('b'), out('c')], { stream: 's1', seq: 0 }) // landed, but the daemon timed out and resent it with a new frame
  ctx.bridge.submit('m', [out('d')], { stream: 's2', seq: 0 }) // daemon restarted
  ctx.bridge.submit('m', [out('e')]) // an old daemon: no seq, never skipped
  ctx.bridge.submit('m', [{ type: 'control', requestId: 'r1', event: 'exit', exitCode: 0, signal: null } as ResponseFrame], { stream: 's2', seq: 1 })
  await p
  assert.deepEqual(got, ['a', 'b', 'c', 'd', 'e'])
  cleanup()
})
