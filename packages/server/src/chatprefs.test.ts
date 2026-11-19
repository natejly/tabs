import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatPrefsView } from '@boathouse/protocol'
import { createApp } from './http.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const DEV = { authorization: 'Bearer dev-token', 'content-type': 'application/json' }
const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? ({ kind: 'device', deviceId: 'phone', platform: 'ios' } as never) : undefined),
}
/** A custom provider whose models are typed by hand: usable with no key and no network (its /models list fails fast). */
const CUSTOM = { id: 'acme', name: 'Acme', baseUrl: 'http://127.0.0.1:1', keyRef: 'custom:acme', models: ['fast-1', 'deep-2'] }
const setup = () => {
  const fake = new FakeClaude([[text('one')], [text('two')], [text('three')], [text('four')]])
  const m = makeCtx(fake, undefined, [devicePlugin])
  m.ctx.plugins.start() // the plugin's settings and key listeners
  m.ctx.settings.put({ customProviders: [CUSTOM], effort: 'medium' } as never, 'owner')
  return { ...m, fake, app: createApp(m.ctx, 'tok') }
}
const turn = async (ctx: ReturnType<typeof setup>['ctx'], id: string, n: number) => { await ctx.loop.sendPrompt({ agentId: id, messageId: `m${n}`, text: `hi ${n}` }); await ctx.loop.idle(id) }

test('chatprefs: the next turn is built with the chat model and effort; clearing returns to the Bot defaults', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    await turn(ctx, a.id, 1)
    const base = fake.calls[0]!
    assert.equal(base.effort, 'medium')
    const put = async (body: unknown, h = H) => app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: h, body: JSON.stringify(body) })
    const r = await put({ model: 'acme:deep-2', effort: 'high' })
    assert.equal(r.status, 200)
    const v = (await r.json()) as ChatPrefsView
    assert.deepEqual([v.model, v.effort, v.botEffort], ['acme:deep-2', 'high', 'medium'])
    assert.equal(v.botModel, base.model, 'the fallback shown is the Bot default')
    await turn(ctx, a.id, 2)
    assert.equal(fake.calls[1]!.model, 'acme:deep-2')
    assert.equal(fake.calls[1]!.effort, 'high')
    assert.equal(ctx.agents.get(a.id)!.model, a.model, 'the Bot itself is untouched')
    assert.equal(ctx.settings.get().effort, 'medium', 'so is the global effort')
    // effort alone keeps the Bot's model; null clears one field
    await put({ model: null })
    await turn(ctx, a.id, 3)
    assert.equal(fake.calls[2]!.model, base.model)
    assert.equal(fake.calls[2]!.effort, 'high')
    const cleared = (await (await put({ effort: null })).json()) as ChatPrefsView
    assert.equal(cleared.model, undefined); assert.equal(cleared.effort, undefined)
    await turn(ctx, a.id, 4)
    assert.equal(fake.calls[3]!.model, base.model)
    assert.equal(fake.calls[3]!.effort, 'medium')
  } finally { cleanup() }
})

test('chatprefs: persists with the chat, is per chat and per Bot', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    const b = ctx.agents.create({ name: 'Other' })
    await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model: 'acme:fast-1', effort: 'low' }) })
    const get = async (id: string) => (await (await app.request(`/api/agents/${id}/chatprefs`, { headers: H })).json()) as ChatPrefsView
    assert.equal((await get(a.id)).model, 'acme:fast-1')
    assert.equal((await get(b.id)).model, undefined, 'another Bot is unaffected')
    await turn(ctx, b.id, 1)
    assert.notEqual(fake.calls[0]!.model, 'acme:fast-1')
    assert.equal(fake.calls[0]!.effort, 'medium')
    // a fresh app over the same database (a reload / restart) still has it
    assert.equal(((await (await createApp(ctx, 'tok').request(`/api/agents/${a.id}/chatprefs`, { headers: H })).json()) as ChatPrefsView).effort, 'low')
  } finally { cleanup() }
})

test('chatprefs: a phone can read but never write; a model that is not usable is refused; junk is a 400', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    const url = `/api/agents/${a.id}/chatprefs`
    assert.equal((await app.request(url, { method: 'PUT', headers: DEV, body: JSON.stringify({ effort: 'high' }) })).status, 403)
    assert.equal((await app.request(url, { headers: DEV })).status, 200)
    assert.equal((await app.request(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)
    for (const body of [{ model: 'acme:not-listed' }, { model: 'nosuch:x' }, { effort: 'max' }, { effort: 'high', extra: 1 }, { model: '' }]) {
      assert.equal((await app.request(url, { method: 'PUT', headers: H, body: JSON.stringify(body) })).status, 400, JSON.stringify(body))
    }
    assert.equal((await app.request(url, { method: 'PUT', headers: H, body: 'nope' })).status, 400)
    assert.deepEqual(await (await app.request(url, { headers: H })).json().then((v: ChatPrefsView) => [v.model, v.effort]), [undefined, undefined], 'nothing stuck')
    assert.equal((await app.request('/api/agents/nope/chatprefs', { method: 'PUT', headers: H, body: '{}' })).status, 404)
  } finally { cleanup() }
})

test('chatprefs: deleting the Bot deletes its picks', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    ctx.agents.ensureMain()
    const b = ctx.agents.create({ name: 'Temp' })
    await app.request(`/api/agents/${b.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ effort: 'low' }) })
    const rows = () => ctx.db.prepare("SELECT COUNT(*) AS n FROM chat_prefs WHERE agent_id=?").get(b.id) as { n: number }
    assert.equal(rows().n, 1)
    assert.equal((await app.request(`/api/agents/${b.id}`, { method: 'DELETE', headers: H })).status, 200)
    assert.equal(rows().n, 0)
  } finally { cleanup() }
})

test('chatprefs: another Bot run on this chat (ask_bot, workers) does not inherit the pick', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    const b = ctx.agents.create({ name: 'Other' })
    await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model: 'acme:deep-2', effort: 'high' }) })
    const { agentForTurn } = await import('./turnhooks.js')
    const own = agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId)
    assert.deepEqual([own.model, own.effort], ['acme:deep-2', 'high'])
    const other = agentForTurn(ctx, ctx.agents.get(b.id)!, a.currentSessionId) // B running on A's target
    assert.equal(other.model, b.model); assert.equal(other.effort, undefined)
  } finally { cleanup() }
})

const BETA = { id: 'beta', name: 'Beta', baseUrl: 'http://127.0.0.1:1', keyRef: 'custom:beta', models: ['b-1'] }
const notices = (ctx: ReturnType<typeof setup>['ctx'], id: string, sid: string) => ctx.tx.page(id, undefined, 100, sid).filter((e) => e.body.kind === 'notice' && /no longer connected/.test(e.body.text)).length

test('chatprefs: a pick whose provider is gone is dropped; GET says so; the notice comes from a real turn only, once; effort and reset still work', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    ctx.settings.put({ customProviders: [CUSTOM, BETA] } as never, 'owner')
    const a = ctx.agents.ensureMain()
    const url = `/api/agents/${a.id}/chatprefs`
    const put = (body: unknown) => app.request(url, { method: 'PUT', headers: H, body: JSON.stringify(body) })
    assert.equal((await put({ model: 'acme:deep-2' })).status, 200)
    ctx.settings.put({ customProviders: [BETA] } as never, 'owner') // acme disconnected
    const { agentForTurn } = await import('./turnhooks.js')
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model !== 'acme:deep-2') // the settings change refreshed the cache
    const v = (await (await app.request(url, { headers: H })).json()) as ChatPrefsView
    assert.equal(v.usable, false)
    assert.equal(notices(ctx, a.id, a.currentSessionId), 0, 'a GET and a read-path view post nothing')
    assert.equal((await put({ effort: 'low' })).status, 200, 'an effort change must not be blocked by the dead model')
    await turn(ctx, a.id, 1)
    assert.notEqual(fake.calls[0]!.model, 'acme:deep-2')
    assert.equal(fake.calls[0]!.effort, 'low')
    await turn(ctx, a.id, 2)
    assert.equal(notices(ctx, a.id, a.currentSessionId), 1, 'told once')
    // the provider comes back, then goes again: told again
    ctx.settings.put({ customProviders: [CUSTOM, BETA] } as never, 'owner')
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model === 'acme:deep-2')
    ctx.settings.put({ customProviders: [BETA] } as never, 'owner')
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model !== 'acme:deep-2')
    fake.script.push([text('five')]); await turn(ctx, a.id, 3)
    assert.equal(notices(ctx, a.id, a.currentSessionId), 2, 'told again after it came back and failed again')
    assert.equal((await put({ model: null, effort: null })).status, 200)
  } finally { cleanup() }
})

test('chatprefs: with no provider connected at all, the pick is still dropped and the chat is told', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model: 'acme:deep-2' }) })
    ctx.settings.put({ customProviders: [] } as never, 'owner')
    const { agentForTurn } = await import('./turnhooks.js')
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model !== 'acme:deep-2')
    await turn(ctx, a.id, 1)
    assert.notEqual(fake.calls[0]!.model, 'acme:deep-2')
    assert.equal(notices(ctx, a.id, a.currentSessionId), 1)
  } finally { cleanup() }
})

test('chatprefs: effort is a turn-only field: a Bot patch cannot store it', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    await app.request(`/api/agents/${a.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ effort: 'high', name: 'Renamed' }) })
    const got = ctx.agents.get(a.id)!
    assert.equal(got.name, 'Renamed'); assert.equal(got.effort, undefined)
  } finally { cleanup() }
})

test('chatprefs: removing a provider key drops the pick right away, with no Settings change', async () => {
  const saved = { fake: process.env.BOATHOUSE_FAKE_PROVIDER, fw: process.env.FIREWORKS_API_KEY }
  process.env.BOATHOUSE_FAKE_PROVIDER = '1' // the provider list is the offline fake: no network
  process.env.FIREWORKS_API_KEY = '' // nothing leaks in from a parent .env
  const { ctx, app, cleanup } = setup()
  try {
    const { storeKey } = await import('./providers/keys.js')
    storeKey(ctx, 'fireworks', 'fw-test-key-123456789')
    const a = ctx.agents.ensureMain()
    const url = `/api/agents/${a.id}/chatprefs`
    assert.equal((await app.request(url, { method: 'PUT', headers: H, body: JSON.stringify({ model: 'fireworks:fake-model-01' }) })).status, 200)
    const { agentForTurn } = await import('./turnhooks.js')
    const model = () => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model
    assert.equal(model(), 'fireworks:fake-model-01')
    assert.equal((await app.request('/api/providers/fireworks', { method: 'DELETE', headers: H })).status, 200)
    await waitFor(() => model() !== 'fireworks:fake-model-01')
    assert.equal(((await (await app.request(url, { headers: H })).json()) as ChatPrefsView).usable, false)
  } finally {
    cleanup()
    for (const [k, v] of [['BOATHOUSE_FAKE_PROVIDER', saved.fake], ['FIREWORKS_API_KEY', saved.fw]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
})
