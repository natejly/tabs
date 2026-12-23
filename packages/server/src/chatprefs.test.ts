import { collectNotices } from './notices.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatPrefsView } from '@boathouse/protocol'
import { createApp } from './http.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'
import { forgetPlan } from './plugins/chatgpt/session.js'
import { planConfig, setPlanConfig } from './plugins/claude-plan/status.js'
import { setCliProvider, setPlanModels } from './providers/keys.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const DEV = { authorization: 'Bearer dev-token', 'content-type': 'application/json' }
const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? ({ kind: 'device', deviceId: 'phone', platform: 'ios' } as never) : undefined),
}
/** Two connections a chat can pick from, with no CLI or network: the Claude plan (its switch is the real one, so toggling it exercises the real signal) and the ChatGPT login (`chatgpt.on`). */
const DEEP = 'claude-cli:claude-sonnet-5-5'
const FAST = 'claude-cli:claude-haiku-5-5'
const GPT = 'openai:gpt-6.1-terra'
const chatgpt = { on: true }
const setup = () => {
  const fake = new FakeClaude([[text('one')], [text('two')], [text('three')], [text('four')]])
  const m = makeCtx(fake, undefined, [devicePlugin])
  m.ctx.plugins.start() // the plugin's settings and connection listeners
  chatgpt.on = true
  setCliProvider(async (c) => ({ enabled: planConfig(c).enabled, state: 'signed_in' }))
  setPlanModels(async () => (chatgpt.on ? [{ id: GPT, label: 'GPT-6.1 Terra', pays: 'plan' as const }] : []))
  setPlanConfig(m.ctx, { enabled: true })
  m.ctx.settings.put({ effort: 'medium' } as never, 'owner')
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
    const r = await put({ model: DEEP, effort: 'high' })
    assert.equal(r.status, 200)
    const v = (await r.json()) as ChatPrefsView
    assert.deepEqual([v.model, v.effort, v.botEffort], [DEEP, 'high', 'medium'])
    assert.equal(v.botModel, base.model, 'the fallback shown is the Bot default')
    await turn(ctx, a.id, 2)
    assert.equal(fake.calls[1]!.model, DEEP)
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
    await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model: FAST, effort: 'low' }) })
    const get = async (id: string) => (await (await app.request(`/api/agents/${id}/chatprefs`, { headers: H })).json()) as ChatPrefsView
    assert.equal((await get(a.id)).model, FAST)
    assert.equal((await get(b.id)).model, undefined, 'another Bot is unaffected')
    await turn(ctx, b.id, 1)
    assert.notEqual(fake.calls[0]!.model, FAST)
    assert.equal(fake.calls[0]!.effort, 'medium')
    // a fresh app over the same database (a reload / restart) still has it
    assert.equal(((await (await createApp(ctx, 'tok').request(`/api/agents/${a.id}/chatprefs`, { headers: H })).json()) as ChatPrefsView).effort, 'low')
  } finally { cleanup() }
})

test('chatprefs: a phone can read but never write; a model that is not usable is refused; junk is a 400', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain(); notices(ctx, a.id, a.currentSessionId)
    const url = `/api/agents/${a.id}/chatprefs`
    assert.equal((await app.request(url, { method: 'PUT', headers: DEV, body: JSON.stringify({ effort: 'high' }) })).status, 403)
    assert.equal((await app.request(url, { headers: DEV })).status, 200)
    assert.equal((await app.request(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)
    for (const body of [{ model: 'claude-cli:claude-nonesuch' }, { model: 'nosuch:x' }, { effort: 'max' }, { effort: 'high', extra: 1 }, { model: '' }]) {
      assert.equal((await app.request(url, { method: 'PUT', headers: H, body: JSON.stringify(body) })).status, 400, JSON.stringify(body))
    }
    assert.equal((await app.request(url, { method: 'PUT', headers: H, body: 'nope' })).status, 400)
    assert.deepEqual(await (await app.request(url, { headers: H })).json().then((v: ChatPrefsView) => [v.model, v.effort]), [undefined, undefined], 'nothing stuck')
    assert.equal((await app.request('/api/agents/nope/chatprefs', { method: 'PUT', headers: H, body: '{}' })).status, 404)
  } finally { cleanup() }
})

test('chatprefs: a newer Claude id the list does not name yet (Opus 5.6, a later 5.9) is accepted and reaches the turn', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    for (const [n, model] of [[1, 'claude-cli:claude-opus-5-6'], [2, 'claude-cli:claude-opus-5-9']] as const) {
      const r = await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model }) })
      assert.equal(r.status, 200, model)
      assert.equal(((await r.json()) as ChatPrefsView).usable, undefined, 'not shown as dead')
      await turn(ctx, a.id, n)
      assert.equal(fake.calls.at(-1)!.model, model)
    }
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
    await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model: DEEP, effort: 'high' }) })
    const { agentForTurn } = await import('./turnhooks.js')
    const own = agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId)
    assert.deepEqual([own.model, own.effort], [DEEP, 'high'])
    const other = agentForTurn(ctx, ctx.agents.get(b.id)!, a.currentSessionId) // B running on A's target
    assert.equal(other.model, b.model); assert.equal(other.effort, undefined)
  } finally { cleanup() }
})

const heard = new WeakMap<object, string[]>()
const notices = (ctx: ReturnType<typeof setup>['ctx'], _id: string, _sid: string) => { if (!heard.has(ctx)) heard.set(ctx, collectNotices(ctx.hub)); return heard.get(ctx)!.filter((t) => /no longer connected/.test(t)).length }

test('chatprefs: a pick whose provider is gone is dropped; GET says so; the notice comes from a real turn only, once; effort and reset still work', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    const url = `/api/agents/${a.id}/chatprefs`
    const put = (body: unknown) => app.request(url, { method: 'PUT', headers: H, body: JSON.stringify(body) })
    assert.equal((await put({ model: DEEP })).status, 200)
    setPlanConfig(ctx, { enabled: false }) // the Claude plan disconnected; the ChatGPT login stays
    const { agentForTurn } = await import('./turnhooks.js')
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model !== DEEP) // the switch refreshed the cache
    const v = (await (await app.request(url, { headers: H })).json()) as ChatPrefsView
    assert.equal(v.usable, false)
    assert.equal(notices(ctx, a.id, a.currentSessionId), 0, 'a GET and a read-path view post nothing')
    assert.equal((await put({ effort: 'low' })).status, 200, 'an effort change must not be blocked by the dead model')
    await turn(ctx, a.id, 1)
    assert.notEqual(fake.calls[0]!.model, DEEP)
    assert.equal(fake.calls[0]!.effort, 'low')
    await turn(ctx, a.id, 2)
    assert.equal(notices(ctx, a.id, a.currentSessionId), 1, 'told once')
    // the provider comes back, then goes again: told again
    setPlanConfig(ctx, { enabled: true })
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model === DEEP)
    setPlanConfig(ctx, { enabled: false })
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model !== DEEP)
    fake.script.push([text('five')]); await turn(ctx, a.id, 3)
    assert.equal(notices(ctx, a.id, a.currentSessionId), 2, 'told again after it came back and failed again')
    assert.equal((await put({ model: null, effort: null })).status, 200)
  } finally { cleanup() }
})

test('chatprefs: with no provider connected at all, the pick is still dropped and the chat is told', async () => {
  const { ctx, fake, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain(); notices(ctx, a.id, a.currentSessionId)
    await app.request(`/api/agents/${a.id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ model: DEEP }) })
    chatgpt.on = false
    setPlanConfig(ctx, { enabled: false })
    const { agentForTurn } = await import('./turnhooks.js')
    await waitFor(() => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model !== DEEP)
    await turn(ctx, a.id, 1)
    assert.notEqual(fake.calls[0]!.model, DEEP)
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

test('chatprefs: Start fresh drops the chat pick (its row is removed); another Bot\'s row is left alone', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    const b = ctx.agents.create({ name: 'Other' })
    for (const id of [a.id, b.id]) await app.request(`/api/agents/${id}/chatprefs`, { method: 'PUT', headers: H, body: JSON.stringify({ effort: 'low' }) })
    const count = () => (ctx.db.prepare('SELECT COUNT(*) AS n FROM chat_prefs').get() as { n: number }).n
    assert.equal(count(), 2)
    const { startFresh } = await import('./plugins/botthreads/threads.js')
    startFresh(ctx, a.id)
    assert.equal(count(), 1)
    assert.equal((ctx.db.prepare('SELECT agent_id AS a FROM chat_prefs').get() as { a: string }).a, b.id)
  } finally { cleanup() }
})

test('chatprefs: signing out of the ChatGPT login drops the pick right away, with no Settings change', async () => {
  const { ctx, app, cleanup } = setup()
  try {
    const a = ctx.agents.ensureMain()
    const url = `/api/agents/${a.id}/chatprefs`
    assert.equal((await app.request(url, { method: 'PUT', headers: H, body: JSON.stringify({ model: GPT }) })).status, 200)
    const { agentForTurn } = await import('./turnhooks.js')
    const model = () => agentForTurn(ctx, ctx.agents.get(a.id)!, a.currentSessionId).model
    assert.equal(model(), GPT)
    chatgpt.on = false
    forgetPlan(ctx) // what the sign-out route runs
    await waitFor(() => model() !== GPT)
    assert.equal(((await (await app.request(url, { headers: H })).json()) as ChatPrefsView).usable, false)
  } finally { cleanup() }
})
