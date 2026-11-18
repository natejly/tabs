import assert from 'node:assert/strict'
import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { serve } from '@hono/node-server'
import { PROVIDER_IDS, type OpenCodeStatus } from '@boathouse/protocol'
import { ConfigError } from '../../claude.js'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { providerClient } from '../../providers/cliclient.js'
import { capsOf } from '../../providers/caps.js'
import { allProviders, connect, providerInfo, removeKey, usableModels } from '../../providers/keys.js'
import { createRouter } from '../../providers/router.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { S, type ToolDef } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { TEST_BIN, TEST_HOME } from './cli.js'
import { startFakeOpenAI, writeFakeConfig, type FakeOpenAI } from './fakeopenai.js'
import openCode from './index.js'
import { createOpenCodeClient } from './client.js'
import { listModels, openCodeConfig, resetStatus } from './status.js'

// The Settings > Models side: the switch, the provider row, the router. REAL OpenCode (isolated HOME) against the local fake model.
const BIN = process.env[TEST_BIN] ?? ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode'].find((p) => fs.existsSync(p))
const real = { skip: BIN ? false : 'opencode is not installed' }
let fake: FakeOpenAI
let work: string
const prev = { home: process.env[TEST_HOME], bin: process.env[TEST_BIN] }
before(async () => {
  if (!BIN) return
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-provider-'))
  process.env[TEST_BIN] = BIN
  process.env[TEST_HOME] = path.join(work, 'home')
  fake = await startFakeOpenAI()
  writeFakeConfig(path.join(work, 'home'), fake.url)
})
after(async () => {
  if (!BIN) return
  await fake.close()
  if (prev.home === undefined) delete process.env[TEST_HOME]; else process.env[TEST_HOME] = prev.home
  if (prev.bin === undefined) delete process.env[TEST_BIN]; else process.env[TEST_BIN] = prev.bin
  fs.rmSync(work, { recursive: true, force: true })
})

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}
const turn = { system: [], messages: [{ role: 'user' as const, content: 'hi' }], tools: [], effort: 'low' as const, agentId: 'a', sessionId: 's', source: 'user' as const }

test('opencode is a built-in provider with no key: listed last, never connectable by key', async () => {
  assert.equal(PROVIDER_IDS.at(-1), 'opencode')
  const m = makeCtx(new FakeClaude([]))
  try {
    await assert.rejects(connect(m.ctx, 'opencode', 'sk-whatever-1234'), (e) => e instanceof HttpError && e.status === 400)
    assert.throws(() => removeKey(m.ctx, 'opencode'), (e) => e instanceof HttpError && e.status === 400)
    assert.deepEqual((await allProviders(m.ctx)).map((p) => p.id), PROVIDER_IDS)
  } finally { m.cleanup() }
})

test('off by default: no models are offered, nothing is started to find out, and the router refuses an opencode: model', real, async () => {
  resetStatus()
  const m = makeCtx(new FakeClaude([]))
  const stop = openCode.start!(m.ctx)
  try {
    assert.equal(openCodeConfig(m.ctx).botModels, false)
    const p = await providerInfo(m.ctx, 'opencode')
    assert.deepEqual([p.connected, p.models], [false, []])
    assert.ok(!(await usableModels(m.ctx)).some((id) => id.startsWith('opencode:')))
    const router = createRouter(() => 'k', undefined, undefined, undefined, undefined, undefined, providerClient)
    await assert.rejects(router.stream({ ...turn, model: 'opencode:fake/fake-1' }, { start() {}, delta() {} }), (e) => e instanceof ConfigError && /Settings/.test(e.message))
    assert.equal(router.runsUnattended!('opencode:fake/fake-1', 'user'), false, 'switched off: nothing runs')
  } finally { stop(); m.cleanup(); resetStatus() }
})

test('the owner switches it on: the models of their sign-in become pickable, a Bot turn runs through the router, and off stops it all', real, async () => {
  resetStatus()
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const app = createApp(ctx, ensureToken(root))
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hit = (tok: string, method: string, p: string, body: unknown = {}) => fetch(base + p, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) })
  const owner = ensureToken(root)
  const stop = openCode.start!(ctx)
  try {
    assert.equal((await hit('dev-token', 'PUT', '/api/opencode/bot-models', { enabled: true })).status, 403, 'a paired device cannot turn on a billing route')
    assert.equal(openCodeConfig(ctx).botModels, false)
    assert.equal((await hit(owner, 'PUT', '/api/opencode/bot-models', { enabled: 'yes' })).status, 400)
    // the settings page cannot carry the switch
    await hit(owner, 'PUT', '/api/settings', { ...ctx.settings.get(), botModels: true })
    assert.equal(openCodeConfig(ctx).botModels, false)

    const on = await hit(owner, 'PUT', '/api/opencode/bot-models', { enabled: true })
    assert.equal(on.status, 200)
    const st = (await on.json()) as OpenCodeStatus
    assert.equal(st.state, 'ready')
    assert.equal(st.botModels, true)
    assert.deepEqual(st.models, [{ id: 'opencode:fake/fake-1', label: 'Fake 1 · fake' }], 'only the signed-in provider\'s models, not OpenCode\'s free public ones')

    const p = await providerInfo(ctx, 'opencode')
    assert.equal(p.connected, true)
    assert.deepEqual(p.models.map((x) => [x.id, x.pays]), [['opencode:fake/fake-1', 'plan']])
    assert.ok((await usableModels(ctx)).includes('opencode:fake/fake-1'))
    const caps = capsOf('opencode:fake/fake-1')
    assert.equal(caps.contextWindow, 100_000, 'the window OpenCode lists')
    assert.equal(caps.vision, false, 'text only: images are not forwarded')
    assert.equal(caps.tools, true)

    // a Bot's turn on that model goes through the router to the OpenCode client
    const router = createRouter(() => undefined, undefined, undefined, undefined, undefined, undefined, providerClient)
    const seen: string[] = []
    const m = await router.stream({ ...turn, model: 'opencode:fake/fake-1' }, { start: () => undefined, delta: (_k, t) => void seen.push(t) })
    assert.equal(m.stop_reason, 'end_turn')
    assert.deepEqual(seen, ['Hello from the fake provider.'])
    assert.equal(router.runsUnattended!('opencode:fake/fake-1', 'user'), true)
    assert.equal(router.runsUnattended!('opencode:fake/fake-1', 'routine'), false, 'attended chats only')
    await assert.rejects(router.stream({ ...turn, model: 'opencode:fake/fake-1', source: 'routine' }, { start() {}, delta() {} }), ConfigError)

    // Stop all reaches it
    assert.equal(openCode.halt!(ctx), 1)

    const off = await hit(owner, 'PUT', '/api/opencode/bot-models', { enabled: false })
    assert.equal(((await off.json()) as OpenCodeStatus).botModels, false)
    assert.deepEqual((await providerInfo(ctx, 'opencode')).models, [])
    assert.ok(!(await usableModels(ctx)).some((id) => id.startsWith('opencode:')))
    await assert.rejects(router.stream({ ...turn, model: 'opencode:fake/fake-1', sessionId: 's2' }, { start() {}, delta() {} }), ConfigError)
    assert.equal(openCode.halt!(ctx), 0)

    // provider routes: no key to set or remove
    assert.equal((await hit(owner, 'PUT', '/api/providers/opencode', { key: 'abcdefghij' })).status, 400)
    assert.equal((await hit(owner, 'DELETE', '/api/providers/opencode')).status, 400)
  } finally { stop(); server.close(); cleanup(); resetStatus() }
})

/** Test plugin: send_it is gated (an outbound card), so the loop's gate decides, not OpenCode. */
function gp(counts: Record<string, number>): PluginManifest {
  const t: ToolDef = { name: 'send_it', description: 'send', properties: { x: S('x') }, required: [], summary: () => 'send it', surface: 'outbound', async run() { counts.send_it = (counts.send_it ?? 0) + 1; return 'ran send_it' } }
  return { id: 'gp', name: 'GP', icon: 'x', version: '1', description: '', hot: ['send_it'], outbound: [], defaultEnabled: false, tools: [t] }
}

test('through the real loop: a gated tool the model calls waits for the owner\'s approval card, and only the loop runs it', real, async () => {
  const counts: Record<string, number> = {}
  const client = createOpenCodeClient({ enabled: () => true })
  const m = makeCtx(client, undefined, [gp(counts)])
  m.ctx.settings.put({ model: 'opencode:fake/fake-1' }, 'owner')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'gp'] })
  try {
    await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'CALLS: send_it|{"x":"a"}' })
    await waitFor(() => m.ctx.approvals.pending().length === 1, 60_000)
    assert.equal(counts.send_it ?? 0, 0, 'nothing ran before approval: OpenCode only parked the call')
    m.ctx.approvals.resolve(m.ctx.approvals.pending()[0]!.approvalId, 'allow-once')
    await m.ctx.loop.idle(main.id)
    assert.equal(counts.send_it, 1, 'the loop ran it once')
    assert.ok(JSON.stringify(fake.requests.at(-1)!.messages).includes('ran send_it'), 'the model got the loop\'s result')
  } finally { client.stopAll(); m.cleanup() }
})

test('listModels: a config-defined provider\'s models are listed in the id form sessions accept, even with no price or window; unconnected providers and the free public one are not', async () => {
  // shaped like `opencode serve` for an owner whose opencode.json defines providers.fireworks-ai with three models and no cost or limit of its own
  const fw = (id: string, extra: object = {}) => ({ providerID: 'fireworks-ai', id, name: id.split('/').pop(), enabled: true, status: 'active', capabilities: { tools: true }, ...extra })
  const rows = [
    fw('accounts/fireworks/models/ember-1'), fw('accounts/fireworks/models/glm-5p3', { limit: { context: 1048573 }, cost: [{ input: 1.4, output: 4.4 }] }), fw('accounts/fireworks/models/deepseek-v4p1-flash', { name: undefined }),
    fw('accounts/fireworks/models/old', { status: 'deprecated' }), fw('accounts/fireworks/models/off', { enabled: false }), fw('accounts/fireworks/models/chat-only', { capabilities: { tools: false } }),
    { providerID: 'opencode', id: 'hy4-flash-free', name: 'Hy4', enabled: true, capabilities: { tools: true }, cost: [{ input: 0, output: 0 }] },
    { providerID: 'anthropic', id: 'claude-x', name: 'X', enabled: true, capabilities: { tools: true } }, // in the catalog, not signed in
  ]
  const out = await listModels({ get: (async (p: string) => (p === '/api/model' ? rows : [])) as never }, ['fireworks-ai'])
  assert.deepEqual(out.map((m) => m.id).sort(), ['opencode:fireworks-ai/accounts/fireworks/models/deepseek-v4p1-flash', 'opencode:fireworks-ai/accounts/fireworks/models/ember-1', 'opencode:fireworks-ai/accounts/fireworks/models/glm-5p3'])
  const ember = out.find((m) => m.id.endsWith('ember-1'))!
  assert.deepEqual([ember.label, ember.priceIn, ember.contextWindow], ['ember-1 · fireworks-ai', undefined, undefined], 'shown anyway, price unknown')
  assert.deepEqual([out.find((m) => m.id.endsWith('glm-5p3'))!.priceIn, out.find((m) => m.id.endsWith('glm-5p3'))!.contextWindow], [1.4, 1048573])
  assert.equal(out.find((m) => m.id.endsWith('deepseek-v4p1-flash'))!.label, 'accounts/fireworks/models/deepseek-v4p1-flash · fireworks-ai', 'a missing name falls back to the id')
})
