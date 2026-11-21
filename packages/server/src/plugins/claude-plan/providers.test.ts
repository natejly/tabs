import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { PROVIDER_IDS } from '@boathouse/protocol'
import { ConfigError } from '../../claude.js'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { allProviders, connect, providerInfo, removeKey } from '../../providers/keys.js'
import { createRouter } from '../../providers/router.js'
import { payerOf } from '../../usage.js'
import { cliClient } from '../../providers/cliclient.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { resetCliCache } from '../claude-code/cli.js'
import claudePlan from './index.js'
import { FAKE, handlers, req, rig } from './rig.js'
import { claudeStatus, planConfig, resetStatus, setPlanConfig } from './status.js'

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}
const throwing: PluginManifest = { id: 'throws', name: 't', icon: 'x', version: '1', description: '', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, health: () => { throw new Error('boom') } }
const models = (async () => new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-5-5' }] }), { status: 200 })) as unknown as typeof fetch

test('14. allProviders lists claude-cli gated, and API-key providers keep working with it off and on', async () => {
  resetStatus()
  const m = makeCtx(new FakeClaude([]))
  try {
    assert.deepEqual((await allProviders(m.ctx)).map((p) => p.id), PROVIDER_IDS)
    const off = await providerInfo(m.ctx, 'claude-cli')
    assert.equal(off.connected, false)
    assert.deepEqual(off.models, [])
    assert.deepEqual(off.unavailable!.map((u) => u.id), ['claude-cli:claude-opus-5-5', 'claude-cli:claude-sonnet-5-5', 'claude-cli:claude-haiku-5-5'])
    assert.ok(off.unavailable!.every((u) => u.unavailable === 'Turn on Claude plan in Settings → Bots & Models → Providers'))
    assert.equal(off.source, null)

    const a = await connect(m.ctx, 'anthropic', 'sk-ant-test-key-1234', models) // an API-key provider, untouched
    assert.equal(a.connected, true)
    assert.deepEqual(a.models.map((x) => x.id), ['anthropic:claude-sonnet-5-5'])

    // on + signed in: usable rows paid by the plan
    const r = rig({ auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }, turns: [[]] })
    const stop = claudePlan.start!(m.ctx)
    try {
      await claudeStatus(m.ctx, FAKE)
      assert.ok((await providerInfo(m.ctx, 'claude-cli')).unavailable?.every((u) => u.unavailable === 'Turn on Claude plan in Settings → Bots & Models → Providers'), 'signed in but switched off: still gated')
      setPlanConfig(m.ctx, { enabled: true })
      const on = await providerInfo(m.ctx, 'claude-cli')
      assert.equal(on.connected, true)
      assert.deepEqual(on.models.map((x) => [x.id, x.pays]), [['claude-cli:claude-opus-5-5', 'plan'], ['claude-cli:claude-sonnet-5-5', 'plan'], ['claude-cli:claude-haiku-5-5', 'plan']])
      assert.equal(on.unavailable, undefined)
      assert.deepEqual((await providerInfo(m.ctx, 'anthropic', models)).models.map((x) => x.id), ['anthropic:claude-sonnet-5-5'])
    } finally { stop(); r.cleanup() }

    // signed out / not installed / expired give their own reason and no usable rows
    for (const [auth, bin, why] of [[{ loggedIn: false, authMethod: 'none' }, FAKE, 'Go to Settings → Bots & Models → Providers → Sign in with Claude'], [{}, '/not/here/claude', 'Install the claude CLI']] as const) {
      resetStatus()
      const r2 = rig({ auth, turns: [[]] })
      await claudeStatus(m.ctx, bin)
      const p = await providerInfo(m.ctx, 'claude-cli')
      assert.equal(p.connected, false)
      assert.deepEqual(p.models, [])
      assert.ok(p.unavailable!.every((u) => u.unavailable === why), why)
      r2.cleanup()
    }
  } finally { resetStatus(); m.cleanup() }
})

test('14. claude-cli takes no key and has no payer but the plan; the router refuses it without a client', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    await assert.rejects(connect(m.ctx, 'claude-cli', 'sk-ant-whatever-1234'), (e) => e instanceof HttpError && e.status === 400)
    assert.throws(() => removeKey(m.ctx, 'claude-cli'), (e) => e instanceof HttpError && e.status === 400)
  } finally { m.cleanup() }
  assert.equal(payerOf('subscription', 'claude-cli:claude-sonnet-5-5', 'user'), 'claude_plan')
  assert.equal(payerOf('subscription', 'openai:gpt-5', 'user'), 'chatgpt_plan')
  assert.equal(payerOf('api_key', 'anthropic:claude-sonnet-5-5', 'user'), 'anthropic_key')
  const router = createRouter(() => 'k')
  await assert.rejects(router.stream({ model: 'claude-cli:claude-sonnet-5-5', system: [], messages: [], tools: [], effort: 'low' }, { start() {}, delta() {} }), (e) => e instanceof ConfigError)
  assert.deepEqual((await router.prewarm!({ model: 'claude-cli:claude-sonnet-5-5', system: [], messages: [], tools: [], effort: 'low' })).content, [])
})

test('14. routes: a paired device gets 403, settings cannot enable it, /health is unchanged off loopback', async () => {
  resetStatus()
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin, throwing])
  const app = createApp(ctx, ensureToken(root))
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const H = (tok: string) => ({ authorization: `Bearer ${tok}`, 'content-type': 'application/json' })
  const hit = (tok: string, method: string, p: string, body: unknown = {}) => fetch(base + p, { method, headers: H(tok), body: method === 'GET' ? undefined : JSON.stringify(body) })
  const r = rig({ auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }, turns: [[]] })
  const stop = claudePlan.start!(ctx)
  try {
    assert.equal((await hit('dev-token', 'PUT', '/api/claude-plan/config', { enabled: true })).status, 403)
    assert.equal((await hit('dev-token', 'GET', '/api/claude-plan/status')).status, 403)
    assert.equal(planConfig(ctx).enabled, false)

    // the settings page cannot carry the switch
    const s = ctx.settings.get()
    await hit(ensureToken(root), 'PUT', '/api/settings', { ...s, claudePlan: { enabled: true }, plugins: { 'claude-plan': { enabled: true } }, enabled: true })
    assert.equal(planConfig(ctx).enabled, false)
    assert.equal(JSON.stringify(ctx.settings.get()).includes('claude-cli'), false)

    // the owner can
    await claudeStatus(ctx, FAKE)
    const on = await hit(ensureToken(root), 'PUT', '/api/claude-plan/config', { enabled: true, prewarm: false })
    assert.equal(on.status, 200)
    assert.equal(((await on.json()) as { enabled: boolean }).enabled, true)
    assert.equal(planConfig(ctx).enabled, true)
    assert.equal((await hit(ensureToken(root), 'GET', '/api/claude-plan/status')).status, 200)
    assert.equal((await hit(ensureToken(root), 'PUT', '/api/claude-plan/config', { enabled: 'yes' })).status, 400)

    // /health: a plain {ok:true} to anyone who is not loopback; loopback also gets plugin health, and a throwing hook is skipped
    assert.ok(((await (await fetch(`${base}/health`)).json()) as { plugins?: unknown }).plugins, 'a real socket from this machine is loopback')
    assert.deepEqual(await (await app.request('/health')).json(), { ok: true })
    const loop = (await (await app.request('/health', {}, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })).json()) as { ok: boolean; plugins: Record<string, { enabled: boolean }> }
    assert.equal(loop.ok, true)
    assert.equal(loop.plugins['claude-plan']!.enabled, true)
    assert.equal('throws' in loop.plugins, false)
    assert.equal(JSON.stringify(loop).includes('@'), false)
    const proxied = await app.request('/health', { headers: { 'x-forwarded-for': '1.2.3.4' } }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })
    assert.deepEqual(await proxied.json(), { ok: true })

    // switched off again: nothing to report, even on loopback
    await hit(ensureToken(root), 'PUT', '/api/claude-plan/config', { enabled: false })
    const off = (await (await app.request('/health', {}, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })).json()) as { ok: boolean; dataRootId: string; plugins?: unknown }
    assert.equal(off.ok, true)
    assert.equal(typeof off.dataRootId, 'string')
    assert.equal(off.dataRootId.length, 12)
    assert.equal('plugins' in off, false)
    // the authenticated summary carries the same map
    const sum = (await (await hit(ensureToken(root), 'GET', '/api/health/summary')).json()) as Record<string, unknown>
    assert.equal('plugins' in sum, false)
    await hit(ensureToken(root), 'PUT', '/api/claude-plan/config', { enabled: true })
    const sum2 = (await (await hit(ensureToken(root), 'GET', '/api/health/summary')).json()) as { plugins?: Record<string, unknown> }
    assert.ok(sum2.plugins?.['claude-plan'])

    // provider routes
    assert.equal((await hit(ensureToken(root), 'PUT', '/api/providers/claude-cli', { key: 'abcdefghij' })).status, 400)
    assert.equal((await hit(ensureToken(root), 'DELETE', '/api/providers/claude-cli')).status, 400)
  } finally { stop(); r.cleanup(); server.close(); cleanup(); resetStatus() }
})

test('Stop all reaches the plugin: halt is 0 without a client, and counts and kills the live child when one exists', async () => {
  assert.equal(claudePlan.halt!({} as never), 0)
  assert.equal(typeof claudePlan.start, 'function')
  assert.equal(claudePlan.hidden, true)
  assert.equal(claudePlan.defaultEnabled, false)
  assert.deepEqual(claudePlan.tools, [])

  // The plugin builds its own client with defaultBin, which asks $SHELL for `command -v claude`: point that at the fake, never the real CLI.
  resetStatus()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const r = rig({ turns: [[{ blocks: [], hang: true }]] })
  const sh = path.join(r.dir, 'sh')
  fs.writeFileSync(sh, `#!/bin/sh\necho '${FAKE}'\n`, { mode: 0o755 })
  const prev = process.env.SHELL
  process.env.SHELL = sh
  resetCliCache()
  const stop = claudePlan.start!(ctx)
  try {
    setPlanConfig(ctx, { enabled: true })
    const turn = cliClient()!.stream(req(), handlers().h).then(() => undefined, (e: Error) => e)
    await waitFor(() => r.of('stdin').length === 1)
    const [pid] = r.of('start').map((e) => e.pid)
    assert.equal(claudePlan.halt!(ctx), 1)
    assert.equal(((await turn) as Error).name, 'AbortError')
    await waitFor(() => { try { process.kill(pid, 0); return false } catch { return true } }, 5000)
    assert.equal(claudePlan.halt!(ctx), 0)
  } finally {
    stop()
    if (prev === undefined) delete process.env.SHELL; else process.env.SHELL = prev
    resetCliCache()
    r.cleanup(); cleanup(); resetStatus()
  }
})
