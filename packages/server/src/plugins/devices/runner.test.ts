// The `runner` pairing scope: an account that only runs coding sessions for this server. Its token opens the routes in ALLOWED and nothing else, whatever plugins add later.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { WebSocket } from 'ws'
import type { Entry, PairCompleteResponse } from '@tabs/protocol'
import { enroll } from '../../../../daemon/src/join.js'
import { machineId } from '../../../../daemon/src/machine-id.js'
import { checkDevice, loadServers } from '../../../../daemon/src/servers.js'
import { isThisComputer, RELAY_SECRET_HEADER, relaySecret } from '../../auth.js'
import type { RemoteSpawnOpts } from '../../bridge-spawn.js'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { upgradeListener } from '../../upgrade.js'
import { done, init, installFake, say, setup } from '../claude-code/fakesdk.js'
import { mem } from '../claude-code/memory.js'
import { remote } from '../claude-code/remotespawn.js'
import { create, stop } from '../claude-code/runner.js'
import { sessions, type Rec } from '../claude-code/store.js'
import type { PluginManifest } from '../types.js'
import { mintPairCode, tailnetSeam } from './index.js'

/** Everything a runner token may call. Adding a line here widens every paired runner: it needs the same care as a new owner token. */
const ALLOWED = ['POST /api/uc/credential', 'GET /api/instance', 'GET /api/devices/me', 'POST /api/devices/me/refresh', 'DELETE /api/devices/me']
/** Routes that need no account and check something else instead (a code, a webhook secret, one session's token, the machine credential). A new one is listed here on purpose, or the walk below fails. */
const PUBLIC = [
  'GET /health', 'GET /open', 'GET /device-proof', 'POST /pair/complete', 'GET /pair/tailnet', 'POST /pair/tailnet', 'POST /pair/vouch', 'POST /hooks/:id', 'POST /hooks/workflows/:name', 'POST /claude-code-hook/:id', 'POST /capture', 'ALL /mcp/up/:name',
  'POST /mcp/pair', 'POST /mcp', 'GET /mcp', 'DELETE /mcp', 'ALL /api/claude-code/remote-mcp/:sid', 'POST /api/ssh/askpass',
]

/** Whoever calls from Tailscale is the owner's own computer, and Tabs there says that it asked. */
const OWN_PC: Pick<typeof tailnetSeam, 'callerAt' | 'vouched'> = { callerAt: async (ip) => ({ name: 'air', names: [`node-${ip}`, ip] }), vouched: async () => 'yes' }

function rig(o: { strict?: boolean; plugins?: PluginManifest[] } = {}) {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, o.plugins)
  if (o.strict) ctx.cfg.exec = 'strict'
  const token = ensureToken(root), app = createApp(ctx, token)
  /** One request from a chosen socket address: a loopback test server cannot be a tailnet peer. */
  const from = async (addr: string, method: string, path: string, x: { token?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
    app.fetch(new Request(`http://127.0.0.1:4000${path}`, { method, headers: { ...(x.token ? { authorization: `Bearer ${x.token}` } : {}), 'content-type': 'application/json', ...x.headers }, ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify(x.body ?? {}) }) }), { incoming: { socket: { remoteAddress: addr } } })
  const call = (method: string, path: string, x: Parameters<typeof from>[3] = {}) => from('127.0.0.1', method, path, x)
  const start = (body: Record<string, unknown> = {}) => call('POST', '/api/devices/pair/start', { token, body: { url: 'http://100.64.0.1:4000', ...body } })
  const code = async (body: Record<string, unknown> = {}) => { const r = await start(body); assert.equal(r.status, 200, await r.clone().text()); return ((await r.json()) as { code: string }).code }
  const redeem = (c: string, id: string, addr = '127.0.0.1', headers: Record<string, string> = {}) => from(addr, 'POST', '/pair/complete', { headers, body: { code: c, label: 'Coding account', platform: 'linux', machineId: id } })
  const pair = async (body: Record<string, unknown>, id: string, addr?: string) => { const r = await redeem(await code(body), id, addr); assert.equal(r.status, 200, await r.clone().text()); return (await r.json()) as PairCompleteResponse }
  return { ctx, root, token, app, from, call, start, code, redeem, pair, cleanup }
}
const refused = async (r: Response, what: string) => {
  assert.equal(r.status, 403, `${what}: ${r.status}`)
  assert.equal(((await r.json()) as { error?: string }).error, 'forbidden', what)
}
/** A path the pattern matches: `:id` -> x, `:n{[0-9]+}` -> 1, `*` -> x. */
const concrete = (p: string) => p.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?\??/g, (_, re?: string) => (re && /^\{\[?(\\d|0-9)/.test(re) ? '1' : 'x')).replace(/\*/g, 'x')
/** Every registered route, once; the app-wide middleware (`*`) is not one. */
const routesOf = (app: { routes: { method: string; path: string }[] }) => [...new Set(app.routes.filter((r) => r.path !== '*' && r.path !== '/*').map((r) => `${r.method} ${r.path}`))]
const verbs = (m: string) => (m === 'ALL' ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] : [m])

test('runner: every registered route but its own five answers 403, and a new public route has to be listed', async () => {
  const r = rig()
  try {
    const p = await r.pair({ scope: 'runner' }, 'm-runner')
    assert.deepEqual([p.grant, p.scope, p.secrets], ['device', 'runner', false])
    const all = routesOf(r.app)
    assert.ok(all.length > 1000, `the walk sees the whole app (${all.length})`)
    for (const a of ALLOWED) assert.ok(all.includes(a), `${a} is a real route`)
    const isPublic = (x: string) => PUBLIC.includes(x) || / \/uc(\/|$)/.test(x) // /uc takes the machine credential, never a device token
    let walked = 0
    for (const x of all) {
      if (isPublic(x)) continue
      const [method, path] = x.split(' ') as [string, string]
      for (const m of verbs(method)) {
        if (ALLOWED.includes(`${m} ${concrete(path)}`)) continue
        await refused(await r.call(m, concrete(path), { token: p.deviceToken }), `${m} ${path}`)
        walked++
      }
    }
    assert.ok(walked > 1000, `${walked} requests`)
    // A public route takes no account at all: this token changes nothing there.
    for (const x of all.filter(isPublic)) {
      const [method, path] = x.split(' ') as [string, string]
      for (const m of verbs(method)) assert.equal((await r.call(m, concrete(path), { token: p.deviceToken })).status, (await r.call(m, concrete(path), { token: 'junk' })).status, `${m} ${path}`)
    }
    // Its own routes work, and only with their own method and exact path.
    const ok = async (m: string, path: string, body?: unknown, token = p.deviceToken) => { const a = await r.call(m, path, { token, body }); assert.equal(a.status, 200, `${m} ${path}: ${await a.clone().text()}`); return (await a.json()) as Record<string, unknown> }
    assert.equal((await ok('GET', '/api/devices/me')).deviceId, 'm-runner')
    await ok('GET', '/api/instance')
    assert.equal(typeof (await ok('POST', '/api/uc/credential', { machineId: 'm-runner', label: 'x' })).credential, 'string')
    assert.equal((await r.call('POST', '/api/uc/credential', { token: p.deviceToken, body: { machineId: 'm-other', label: 'x' } })).status, 403) // for itself only
    for (const [m, path] of [['GET', '/api/uc/credential'], ['PUT', '/api/devices/me'], ['POST', '/api/instance'], ['HEAD', '/api/instance'], ['GET', '/api/instance/'], ['GET', '/api/instance/x'], ['GET', '/api/devices/me/x'], ['GET', '/api/devices/me/refresh'], ['POST', '/api/uc/credential/x'], ['GET', '/api/%69nstance'], ['GET', '//api/instance'], ['GET', '/api/devices/me/../m-runner'], ['GET', '/api/devices/me/%2e%2e/m-runner'], ['GET', '/api/devices'], ['GET', '/api']] as const) {
      const a = await r.call(m, path, { token: p.deviceToken })
      assert.ok(a.status === 403 || a.status === 404, `${m} ${path}: ${a.status}`)
    }
    // A refreshed token is the same runner.
    const next = (await ok('POST', '/api/devices/me/refresh')).deviceToken as string
    assert.notEqual(next, p.deviceToken)
    await refused(await r.call('GET', '/api/agents', { token: next }), 'refreshed')
    await ok('DELETE', '/api/devices/me', undefined, next)
    for (const a of ALLOWED) assert.equal((await r.call(...(a.split(' ') as [string, string]), { token: next })).status, 401, `${a} after it left`)
  } finally { r.cleanup() }
})

test('runner: a plugin added later cannot open anything to it, not even below its own routes', async () => {
  const hit: string[] = []
  const late: PluginManifest = {
    id: 'latecomer', name: 'Latecomer', icon: 'terminal', version: '1.0.0', description: 'Test', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false,
    principalScopes: { runner: ['/api/latecomer', '/api/agents', '/api/approvals/'], code: ['/api/latecomer'] },
    closedScopes: { runner: ['GET /api/latecomer/list', 'GET /api/agents'] },
    routes: (app) => { for (const p of ['/api/latecomer/list', '/api/devices/me/extra', '/latecomer/page']) app.get(p, (c) => { hit.push(p); return c.json({ ok: true }) }) },
  }
  const r = rig({ plugins: [late] })
  try {
    const p = await r.pair({ scope: 'runner' }, 'm-runner')
    for (const path of ['/api/latecomer/list', '/api/devices/me/extra', '/latecomer/page', '/api/agents']) await refused(await r.call('GET', path, { token: p.deviceToken }), path)
    assert.deepEqual(hit, [])
    assert.equal((await r.call('GET', '/api/devices/me', { token: p.deviceToken })).status, 200) // what it had is still there
    // The other scopes are as before: a prefix list that a plugin may extend. Outside /api a limited token is now checked too.
    const code = await r.pair({ scope: 'code' }, 'm-code')
    assert.equal((await r.call('GET', '/api/latecomer/list', { token: code.deviceToken })).status, 200)
    await refused(await r.call('GET', '/latecomer/page', { token: code.deviceToken }), 'code, outside /api')
    assert.equal((await r.call('GET', '/latecomer/page', { token: r.token })).status, 200)
    assert.deepEqual(hit, ['/api/latecomer/list', '/latecomer/page'])
  } finally { r.cleanup() }
})

test('runner: it cannot answer an approval ("allow once" included) or change a setting', async () => {
  const r = rig()
  try {
    const p = await r.pair({ scope: 'runner' }, 'm-runner')
    const agent = r.ctx.agents.ensureMain(), s = agent.currentSessionId
    const call = r.ctx.tx.add(agent.id, s, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
    const gate = r.ctx.approvals.gate({ t: { agent, tAgentId: agent.id, tSessionId: s, mSessionId: s }, surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: call.entryId, input: { command: 'ls' }, summary: '$ ls', detail: 'ls', signal: new AbortController().signal, force: true })
    const card = () => r.ctx.tx.page(agent.id).find((e: Entry) => e.body.kind === 'approval')?.body as { approvalId: string; actionHash: string; status: string } | undefined
    await waitFor(() => card()?.status === 'pending')
    for (const resolution of ['allow-once', 'always', 'always-chat', 'deny']) await refused(await r.call('POST', `/api/approvals/${card()!.approvalId}/resolve`, { token: p.deviceToken, body: { resolution, actionHash: card()!.actionHash } }), resolution)
    assert.equal(card()!.status, 'pending')
    const before = JSON.stringify(r.ctx.settings.get())
    for (const m of ['PUT', 'PATCH', 'POST']) await refused(await r.call(m, '/api/settings', { token: p.deviceToken, body: { autonomyOverride: false } }), `${m} settings`)
    assert.equal(JSON.stringify(r.ctx.settings.get()), before)
    // The same request from the owner goes through, so the refusal above is the token's and not a bad request.
    const yes = await r.call('POST', `/api/approvals/${card()!.approvalId}/resolve`, { token: r.token, body: { resolution: 'deny', actionHash: card()!.actionHash } })
    assert.equal(yes.status, 200, await yes.clone().text())
    await gate
  } finally { r.cleanup() }
})

test('runner: every websocket refuses its token', async () => {
  const r = rig()
  r.ctx.settings.put({ voiceLive: true }, 'owner') // off by default, and then a 404 before the token is looked at
  const server = serve({ fetch: r.app.fetch, port: 0, hostname: '127.0.0.1' })
  server.on('upgrade', upgradeListener(r.ctx))
  await new Promise((ok) => server.once('listening', ok))
  try {
    const p = await r.pair({ scope: 'runner' }, 'm-runner')
    const paths = ['/api/agents/x/display/ws', '/api/voice/live/ws', '/api/mesh/tunnel/3000', '/api/coding/terminals/x/ws', '/api/claude-code/sessions/x/shells/x/ws', '/api/boathouse-browser/x/ws', '/api/boathouse-browser/x/peek', '/api/boathouse-browser/relay']
    const patterns = r.ctx.plugins.list().flatMap((pl) => pl.upgrades?.(r.ctx) ?? []).map((u) => u.pattern)
    for (const re of patterns) assert.ok(paths.some((x) => re.test(x)), `${re} is a new websocket: add a path for it here`)
    const dial = (path: string, token: string) => new Promise<number>((ok) => {
      const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, [`bearer.${token}`, 'device.testcomputer1'], { headers: { authorization: `Bearer ${token}` } })
      ws.once('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); res.resume(); ws.terminate() })
      ws.once('open', () => { ok(101); ws.terminate() })
      ws.on('error', () => ok(0))
    })
    for (const path of paths) {
      assert.equal(await dial(path, p.deviceToken), 401, path)
      if (!path.includes('/mesh/')) assert.notEqual(await dial(path, r.token), 401, `${path}: the owner's token gets further`)
    }
  } finally { (server as unknown as Server).closeAllConnections(); server.close(); r.cleanup() }
})

test('runner: a code or a paired runner can never be made wider', async () => {
  const r = rig()
  const real = { ...tailnetSeam }
  try {
    for (const more of [{ grant: 'owner' }, { secrets: true }, { phone: true }]) assert.equal((await r.start({ scope: 'runner', ...more })).status, 400, JSON.stringify(more))
    // The one who redeems it cannot ask for more.
    const c = await r.code({ scope: 'runner' })
    assert.equal((await r.call('POST', '/pair/complete', { body: { code: c, label: 'x', platform: 'ios', machineId: 'm-runner' } })).status, 403) // no phone powers
    const j = await r.call('POST', '/pair/complete', { body: { code: c, label: 'x', platform: 'linux', machineId: 'm-runner', grant: 'owner', scope: 'code', secrets: true } })
    if (j.status !== 400) {
      const p = (await j.json()) as PairCompleteResponse
      assert.deepEqual([p.grant, p.scope, p.secrets], ['device', 'runner', false])
    } else await r.pair({ scope: 'runner' }, 'm-runner')
    // Saved secrets stay off, whoever asks.
    const on = await r.call('PUT', '/api/devices/m-runner/secrets', { token: r.token, body: { on: true } })
    assert.equal(on.status, 400)
    assert.match(((await on.json()) as { error: string }).error, /only runs coding sessions/)
    assert.equal(r.ctx.bridge.secretsOn('m-runner'), false)
    assert.equal((await r.call('PUT', '/api/devices/m-runner/secrets', { token: r.token, body: { on: false } })).status, 200)
    // Neither while it is paired nor once it expired does pairing without a code turn it into an owner's computer.
    Object.assign(tailnetSeam, OWN_PC)
    assert.equal((await r.call('PUT', '/api/devices/pair/tailnet', { token: r.token, body: { on: true } })).status, 200)
    const auto = (id: string) => r.from('100.64.0.9', 'POST', '/pair/tailnet', { headers: { host: '100.64.0.1:4000' }, body: { label: 'x', platform: 'linux', machineId: id, nonce: 'n' } })
    assert.equal((await auto('m-runner')).status, 409)
    const row = r.ctx.store<{ id: string; expiresAt: number; lastSeenAt: number }>('devices')
    row.put({ ...row.get('m-runner')!, expiresAt: 1, lastSeenAt: 1 })
    const again = await auto('m-runner')
    assert.equal(again.status, 409)
    assert.match(((await again.json()) as { error: string }).error, /only run coding sessions/)
    assert.equal((await auto('m-other')).status, 200) // the switch itself works
  } finally { Object.assign(tailnetSeam, real); r.cleanup() }
})

test('a computer with a runner on it gets full control with a code only: Tailscale does not say which account there asks', async () => {
  const r = rig(), real = { ...tailnetSeam }, PEER = '100.64.0.9', rows = r.ctx.store<{ id: string; expiresAt: number; lastSeenAt: number; revokedAt?: number }>('devices')
  try {
    Object.assign(tailnetSeam, OWN_PC)
    const auto = async (id: string, addr = PEER) => { const x = await r.from(addr, 'POST', '/pair/tailnet', { headers: { host: '100.64.0.1:4000' }, body: { label: 'x', platform: 'linux', machineId: id, nonce: 'n' } }); return [x.status, ((await x.json()) as { error?: string }).error ?? ''] as const }
    const inside = async () => ((await (await r.call('GET', '/api/devices/pair/tailnet', { token: r.token })).json()) as { inside: string[][] }).inside.map((x) => x[0])
    const its = (await r.pair({ scope: 'runner' }, 'm-runner', PEER)).deviceToken
    const no = await auto('m-tabs')
    assert.equal(no[0], 409)
    assert.match(no[1], /only run coding sessions/)
    assert.deepEqual(await inside(), [], 'it cannot use this server, so the app does not say so')
    assert.equal((await auto('m-else', '100.64.0.10'))[0], 200)
    const was = rows.get('m-runner')!
    rows.put({ ...was, expiresAt: 1, lastSeenAt: 1 })
    assert.equal((await auto('m-tabs'))[0], 409, 'expired')
    rows.put(was)
    assert.equal((await r.from(PEER, 'DELETE', '/api/devices/me', { token: its })).status, 200)
    assert.equal((await auto('m-tabs'))[0], 409, 'it left by itself')
    assert.equal((await r.pair({ grant: 'owner' }, 'm-tabs', PEER)).grant, 'owner')
  } finally { Object.assign(tailnetSeam, real); r.cleanup() }
})

test('a computer with a runner on it is known at another address too, also after that runner was removed or before it connected again', async () => {
  for (const end of ['live', 'revoked']) {
    const r = rig(), real = { ...tailnetSeam }
    try {
      Object.assign(tailnetSeam, { ...OWN_PC, callerAt: async (ip: string) => ({ name: 'air', names: ['nAir', ip, 'air.t1.ts.net'] }) })
      await r.pair({ scope: 'runner' }, 'm-runner', '100.64.0.9')
      if (end === 'revoked') assert.equal((await r.call('DELETE', '/api/devices/m-runner', { token: r.token })).status, 200)
      const x = await r.from('100.64.0.19', 'POST', '/pair/tailnet', { headers: { host: '100.64.0.1:4000' }, body: { label: 'x', platform: 'linux', machineId: 'm-tabs', nonce: 'n' } })
      assert.deepEqual([x.status, ((await x.json()) as { reason?: string }).reason], [409, end === 'live' ? undefined : 'removed'], end)
    } finally { Object.assign(tailnetSeam, real); r.cleanup() }
  }
})

test('a removed computer that is let in again with a code for less still does not come back with full control by itself', async () => {
  const r = rig(), real = { ...tailnetSeam }, PEER = '100.64.0.9'
  try {
    Object.assign(tailnetSeam, OWN_PC)
    const auto = async (id: string) => (await r.from(PEER, 'POST', '/pair/tailnet', { headers: { host: '100.64.0.1:4000' }, body: { label: 'x', platform: 'linux', machineId: id, nonce: 'n' } })).status
    assert.equal(await auto('m-1'), 200)
    assert.equal((await r.call('DELETE', '/api/devices/m-1', { token: r.token })).status, 200)
    assert.equal((await r.redeem(await r.code({ grant: 'owner', scope: 'code' }), 'm-link', PEER)).status, 403) // the app makes such a code by itself
    await r.pair({}, 'm-less', PEER)
    assert.equal(await auto('m-2'), 409)
    await r.pair({ grant: 'owner' }, 'm-3', PEER)
    assert.equal(await auto('m-2'), 200)
  } finally { Object.assign(tailnetSeam, real); r.cleanup() }
})

test('strict: on the server itself only a runner can be paired, and a refused code is not spent', async () => {
  const nics = os.networkInterfaces, real = { ...tailnetSeam }
  const OWN = '100.64.0.1', PEER = '100.64.0.9'
  /** A server of its own each time: tries are counted per address. */
  const strictly = async (f: (r: ReturnType<typeof rig>) => Promise<void>) => { const r = rig({ strict: true }); try { await f(r) } finally { r.cleanup() } }
  os.networkInterfaces = () => ({ ...nics(), tailscale0: [{ address: OWN, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: `${OWN}/32` }] })
  try {
    const here = (remoteAddress?: string) => isThisComputer({ env: { incoming: { socket: { remoteAddress } } } })
    for (const a of ['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1', OWN, `::ffff:${OWN}`, undefined]) assert.equal(here(a), true, String(a))
    for (const a of [PEER, `::ffff:${PEER}`, '203.0.113.5']) assert.equal(here(a), false, a)
    for (const body of [{ grant: 'owner' }, {}, { grant: 'owner', scope: 'code' }, { scope: 'chat' }]) await strictly(async (r) => {
      const c = await r.code(body)
      const no = await r.redeem(c, 'm-here')
      assert.equal(no.status, 403, JSON.stringify(body))
      assert.match(((await no.json()) as { error: string }).error, /only be paired to run coding sessions/)
      const what = (id: string, addr: string, headers?: Record<string, string>) => r.redeem(c, id, addr, headers).then((x) => x.status)
      assert.equal(await what('m-here', '::1'), 403)
      assert.equal(await what('m-here', OWN), 403) // its own Tailscale address, as another account here would use
      // What a local program can write into a header changes nothing.
      assert.equal(await what('m-here', '127.0.0.1', { 'tailscale-user-login': 'me@example.com' }), 403)
      assert.equal(await what('m-here', '127.0.0.1', { 'tailscale-user-login': 'me@example.com', 'x-forwarded-for': PEER }), 403)
      assert.equal(await what('m-here', '127.0.0.1', { [RELAY_SECRET_HEADER]: 'guess' }), 403)
      assert.equal(await what('m-peer', PEER), 200, 'the same code still pairs another computer')
      assert.equal(await what('m-peer', '127.0.0.1', { 'tailscale-user-login': 'me@example.com', 'x-forwarded-for': PEER }), 403, 'and its answer is not repeated to a program here')
    })
    await strictly(async (r) => {
      // Pairing without a code gives full control, so never from here.
      Object.assign(tailnetSeam, OWN_PC)
      assert.equal((await r.call('PUT', '/api/devices/pair/tailnet', { token: r.token, body: { on: true } })).status, 200)
      const auto = (addr: string, id: string) => r.from(addr, 'POST', '/pair/tailnet', { headers: { host: '100.64.0.1:4000' }, body: { label: 'x', platform: 'linux', machineId: id, nonce: 'n' } }).then((x) => x.status)
      assert.equal(await auto(OWN, 'm-here'), 403)
      assert.equal(await auto(PEER, 'm-auto'), 200)
      // A host behind the server's own SSH tunnel is not this computer.
      assert.equal((await r.redeem(mintPairCode(r.ctx, 'http://127.0.0.1:47000', 'Remote box'), 'm-ssh', '127.0.0.1', { 'x-forwarded-for': '10.0.0.5', [RELAY_SECRET_HEADER]: relaySecret() })).status, 200)
      assert.equal((await r.pair({ scope: 'runner' }, 'm-here')).scope, 'runner')
      assert.equal((await r.pair({ scope: 'runner' }, 'm-away', PEER)).scope, 'runner') // and it may be another computer
    })
  } finally { os.networkInterfaces = nics; Object.assign(tailnetSeam, real) }
})

test('without strict, pairing on the server itself is as before', async () => {
  const r = rig()
  try {
    assert.equal((await r.pair({ grant: 'owner' }, 'm-owner')).grant, 'owner')
    assert.equal((await r.pair({ scope: 'code' }, 'm-code')).scope, 'code')
  } finally { r.cleanup() }
})

test('strict: the daemon of a paired runner joins, connects and runs a coding session', async () => {
  const r = rig({ strict: true })
  const home = realpathSync(mkdtempSync(join(os.tmpdir(), 'runner-')))
  const server = serve({ fetch: r.app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((ok) => server.once('listening', ok))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const id = machineId(join(home, 'data')), join1 = async (body: Record<string, unknown>) => enroll({ targets: [{ url, code: await r.code(body) }], label: 'Coding account', dataRoot: join(home, 'data') })
  const fake = installFake([[init(), say('hi'), done()]])
  const origLevel = mem.level, origSpawn = remote.spawn
  mem.level = () => 50
  let childOut = '', said = '', daemon: ChildProcess | undefined
  remote.spawn = ((b: Ctx['bridge'], o: RemoteSpawnOpts) => {
    const p = origSpawn(b, { ...o, command: process.execPath, args: ['-e', 'console.log("ran as the runner")'], lookup: false, env: { PATH: process.env.PATH } })
    void (async () => { for await (const c of p.stdout) childOut += c })()
    return p
  }) as never
  try {
    const wide = await join1({ grant: 'owner' })
    assert.ok(!wide[0]!.ok && /only be paired to run coding sessions/.test(wide[0]!.error), JSON.stringify(wide)) // the reason reaches the terminal
    assert.deepEqual(await join1({ scope: 'runner' }), [{ url, ok: true, already: false, grant: 'device' }])
    const { deviceToken } = loadServers(join(home, 'data'))[0]!
    assert.equal(r.ctx.store<{ id: string; scope?: string }>('devices').get(id)?.scope, 'runner')
    // The real daemon, as another account of this computer starts it: its own home and data folder, and no server of its own.
    daemon = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../../../../daemon/src/main.ts', import.meta.url))], { cwd: fileURLToPath(new URL('../../../../daemon', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: home, TABS_DATA_ROOT: join(home, 'data'), TABS_SERVER_URL: url } })
    for (const out of [daemon.stdout!, daemon.stderr!]) out.on('data', (d) => { said += d })
    await waitFor(() => daemon!.exitCode !== null || r.ctx.bridge.listMachines().some((m) => m.machineId === id && m.online))
    assert.equal(daemon.exitCode, null, said)
    assert.deepEqual(await checkDevice(url, deviceToken), { ok: true, deviceId: id, online: true })
    assert.equal(r.ctx.bridge.isHome(id), false)
    setup(r.ctx, home, { repos: [{ id: 'r1', label: 'Repo', path: home, base: 'origin/main', machineId: id }] })
    const rec = (await create(r.ctx, { agentId: r.ctx.agents.ensureMain().id, source: 'user', origin: 'user', repoId: 'r1', prompt: 'do it', machineId: id, worktree: 'none' })) as Rec
    assert.equal(rec.machineId, id)
    await waitFor(() => fake.fakes.length === 1)
    const start = (fake.fakes[0]!.options as { spawnClaudeCodeProcess: (s: unknown) => { exitCode: number | null; once(e: 'exit', cb: () => void): void } }).spawnClaudeCodeProcess
    const p = start({ command: 'claude', args: [], cwd: home, env: {}, signal: new AbortController().signal })
    await new Promise<void>((ok) => p.once('exit', () => ok()))
    assert.equal(p.exitCode, 0)
    assert.match(childOut, /ran as the runner/)
  } finally {
    for (const s of sessions(r.ctx).list()) await stop(r.ctx, s.id).catch(() => {})
    remote.spawn = origSpawn; mem.level = origLevel; fake.restore()
    if (daemon && daemon.exitCode === null) await new Promise((ok) => { daemon!.once('exit', ok); daemon!.kill() });
    (server as unknown as Server).closeAllConnections(); server.close(); r.cleanup(); rmSync(home, { recursive: true, force: true })
  }
})
