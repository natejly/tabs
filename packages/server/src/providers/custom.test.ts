import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../config.js'
import { createApp } from '../http.js'
import type { PluginManifest } from '../plugins/types.js'
import { makeCtx } from '../testutil.js'
import { resolveKey } from './keys.js'
import { splitModel } from './models.js'
import { createRouter } from './router.js'

const KEY = 'sk-stub-SECRET-1234567890'
const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}

/** An OpenAI-compatible stub: /models, and a streamed /chat/completions that answers with text or a tool call. */
async function stub(o: { modelsStatus?: number } = {}) {
  const seen: { url: string; auth?: string; body?: any }[] = []
  const srv = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => (raw += d))
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : undefined
      seen.push({ url: req.url!, auth: req.headers.authorization, body })
      if (req.url === '/v1/models') {
        res.statusCode = o.modelsStatus ?? 200
        return res.end(JSON.stringify({ data: [{ id: 'stub-chat', context_length: 32000 }, { id: 'text-embedding-x' }] }))
      }
      res.setHeader('content-type', 'text/event-stream')
      const chunk = (delta: object, finish?: string) => `data: ${JSON.stringify({ id: 'c1', model: 'stub-chat', choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`
      const wantsTool = Array.isArray(body?.tools) && body.tools.length
      res.write(chunk({ content: 'hello from stub' }))
      if (wantsTool) res.write(chunk({ tool_calls: [{ index: 0, id: 'call_1', function: { name: body.tools[0].function.name, arguments: '{"q":"x"}' } }] }))
      res.write(chunk({}, wantsTool ? 'tool_calls' : 'stop'))
      res.write(`data: ${JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [] })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return { seen, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`, close: () => srv.close() }
}

async function rig(plugins?: PluginManifest[]) {
  let ctxRef: ReturnType<typeof makeCtx>['ctx']
  const router = createRouter((p) => resolveKey(ctxRef, p)?.key, undefined, undefined, undefined, undefined, (id) => ctxRef.settings.get().customProviders.find((c) => c.id === id))
  const m = makeCtx(router, undefined, plugins)
  ctxRef = m.ctx
  const server = serve({ fetch: createApp(m.ctx, ensureToken(m.root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = (tok: string, method: string, p: string, body?: unknown) => fetch(base + p, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const own = (method: string, p: string, body?: unknown) => call(ensureToken(m.root), method, p, body)
  const dev = (method: string, p: string, body?: unknown) => call('dev-token', method, p, body)
  return { ...m, router, own, dev, close: () => (server.close(), m.cleanup()) }
}
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))

test('custom provider: add, test, list models, stream text and a tool call; the key stays sealed everywhere', async () => {
  const s = await stub()
  const r = await rig()
  try {
    const t = await (await r.own('POST', '/api/providers/custom/test', { baseUrl: s.url, key: KEY })).json() as any
    assert.deepEqual(t, { ok: true, models: [{ id: 'stub-chat', label: 'stub-chat' }] }) // the embedding model is filtered out
    const add = await r.own('POST', '/api/providers/custom', { name: 'Stub Lab', baseUrl: s.url, key: KEY })
    assert.equal(add.status, 201)
    const info = await add.json() as any
    assert.equal(info.id, 'stub-lab')
    assert.equal(info.connected, true)
    assert.equal(info.last4, KEY.slice(-4))
    assert.deepEqual(info.models.map((m: any) => m.id), ['stub-lab:stub-chat'])
    assert.equal(info.models[0].contextWindow, 32000)
    const all = await (await r.own('GET', '/api/providers')).json() as any[]
    assert.ok(all.some((p) => p.id === 'stub-lab' && p.custom))

    // text + a tool call through the router, with the stored key as the bearer
    const events: string[] = []
    const msg = await r.router.stream({ model: 'stub-lab:stub-chat', system: [], messages: [{ role: 'user', content: 'hi' }], tools: [{ name: 'lookup', description: 'd', input_schema: { type: 'object', properties: {} } } as never], effort: 'low' }, { start: (k) => events.push(k), delta: () => {} })
    assert.deepEqual(msg.content.map((b) => b.type), ['text', 'tool_use'])
    assert.equal((msg.content[1] as any).name, 'lookup')
    const post = s.seen.find((x) => x.url === '/v1/chat/completions')!
    assert.equal(post.auth, `Bearer ${KEY}`)
    assert.equal(post.body.model, 'stub-chat') // the prefix is stripped
    assert.equal(post.body.reasoning_effort, undefined, 'reasoning params are not sent to an unknown endpoint')

    // a whole turn
    const main = r.ctx.agents.ensureMain()
    r.ctx.agents.update(main.id, { model: 'stub-lab:stub-chat' })
    await r.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'say hello' })
    await r.ctx.loop.idle(main.id)
    assert.ok(r.ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text.includes('hello from stub')))

    // the key is in no response, log, audit row, or file under the data root
    for (const body of [JSON.stringify(info), JSON.stringify(all), await (await r.own('GET', '/api/providers')).text(), await (await r.own('GET', '/api/settings')).text()]) assert.ok(!body.includes(KEY))
    assert.ok(!JSON.stringify(r.ctx.settings.get()).includes(KEY))
    r.ctx.db.pragma('wal_checkpoint(TRUNCATE)')
    for (const f of walk(r.root)) assert.ok(!fs.readFileSync(f).includes(KEY), `${f} holds the plaintext key`)
  } finally { s.close(); r.close() }
})

test('custom provider: an unknown prefix is an explicit error naming it, never an Anthropic call; a bare id is still Anthropic', async () => {
  const r = await rig()
  try {
    await assert.rejects(r.router.stream({ model: 'nope:some-model', system: [], messages: [], tools: [], effort: 'low' }, { start() {}, delta() {} }), /"nope".*isn't set up/)
    await assert.rejects(r.router.review({ model: 'nope:x', system: '', user: '', schema: {} }), /"nope"/)
    assert.deepEqual(splitModel('weird:thing'), { provider: 'weird', id: 'thing' })
    assert.deepEqual(splitModel('claude-sonnet-5-5'), { provider: 'anthropic', id: 'claude-sonnet-5-5' })
    assert.equal(splitModel('anthropic:claude-sonnet-5-5').provider, 'anthropic')
  } finally { r.close() }
})

test('custom provider: validation (built-in id, non-http URL, duplicate, foreign keyRef)', async () => {
  const r = await rig()
  try {
    assert.equal((await r.own('POST', '/api/providers/custom', { name: 'OpenAI', baseUrl: 'https://x.test/v1', id: 'openai' })).status, 400)
    assert.equal((await r.own('POST', '/api/providers/custom', { name: 'A', baseUrl: 'file:///etc/passwd' })).status, 400)
    assert.equal((await r.own('POST', '/api/providers/custom', { name: 'A', baseUrl: 'ftp://x.test' })).status, 400)
    assert.equal((await r.own('POST', '/api/providers/custom', { name: 'Ok', baseUrl: 'https://x.test/v1' })).status, 201)
    assert.equal((await r.own('POST', '/api/providers/custom', { name: 'Ok', baseUrl: 'https://x.test/v1' })).status, 400)
    // a settings PUT cannot point a provider at another provider's sealed key
    const cur = r.ctx.settings.get().customProviders
    assert.equal((await r.own('PUT', '/api/settings', { customProviders: [{ ...cur[0], keyRef: 'openai' }] })).status, 400)
    assert.equal((await r.own('PUT', '/api/settings', { customProviders: [{ ...cur[0], id: 'fireworks', keyRef: 'custom:fireworks' }] })).status, 400)
  } finally { r.close() }
})

test('custom provider: a paired device cannot add, edit, test or remove one, or change the list through settings', async () => {
  const r = await rig([devicePlugin])
  try {
    assert.equal((await r.own('POST', '/api/providers/custom', { name: 'Mine', baseUrl: 'https://x.test/v1', key: KEY })).status, 201)
    assert.equal((await r.dev('POST', '/api/providers/custom', { name: 'Evil', baseUrl: 'https://evil.test/v1' })).status, 403)
    assert.equal((await r.dev('PATCH', '/api/providers/custom/mine', { baseUrl: 'https://evil.test/v1' })).status, 403)
    assert.equal((await r.dev('POST', '/api/providers/custom/test', { baseUrl: 'https://evil.test/v1', id: 'mine' })).status, 403)
    assert.equal((await r.dev('POST', '/api/providers/custom/mine/models', { model: 'x' })).status, 403)
    assert.equal((await r.dev('DELETE', '/api/providers/custom/mine?confirm=1')).status, 403)
    const cur = r.ctx.settings.get().customProviders
    assert.equal((await r.dev('PUT', '/api/settings', { customProviders: [{ ...cur[0], baseUrl: 'https://evil.test/v1' }] })).status, 403)
    assert.equal((await r.dev('PUT', '/api/settings', { customProviders: cur })).status, 200, 'echoing the page back stays allowed')
    assert.equal(r.ctx.settings.get().customProviders[0]!.baseUrl, 'https://x.test/v1')
  } finally { r.close() }
})

test('custom provider: removing one a Bot uses is refused without confirm, names the Bot, and resets it with confirm', async () => {
  const r = await rig()
  try {
    await r.own('POST', '/api/providers/custom', { name: 'Stub Lab', baseUrl: 'http://127.0.0.1:1/v1', key: KEY, models: ['m1'] })
    const main = r.ctx.agents.ensureMain()
    r.ctx.agents.update(main.id, { model: 'stub-lab:m1' })
    const refused = await r.own('DELETE', '/api/providers/custom/stub-lab')
    assert.equal(refused.status, 409)
    assert.match(((await refused.json()) as any).error, new RegExp(main.name))
    assert.equal(r.ctx.settings.get().customProviders.length, 1)
    assert.equal((await r.own('DELETE', '/api/providers/custom/stub-lab?confirm=1')).status, 200)
    assert.equal(r.ctx.settings.get().customProviders.length, 0)
    assert.equal(r.ctx.agents.get(main.id)!.model, '')
    assert.equal(resolveKey(r.ctx, 'stub-lab'), undefined, 'the sealed key goes with it')
  } finally { r.close() }
})

test('custom provider: when /models fails the error is plain words and a hand-added model id is still offered', async () => {
  const s = await stub({ modelsStatus: 401 })
  const r = await rig()
  try {
    const t = await (await r.own('POST', '/api/providers/custom/test', { baseUrl: s.url, key: 'bad' })).json() as any
    assert.equal(t.ok, false)
    assert.match(t.error, /didn't accept that key/)
    await r.own('POST', '/api/providers/custom', { name: 'Stub Lab', baseUrl: s.url, key: KEY })
    const before = await (await r.own('GET', '/api/providers')).json() as any[]
    const p0 = before.find((p) => p.id === 'stub-lab')
    assert.equal(p0.connected, false)
    assert.deepEqual(p0.models, [])
    await r.own('POST', '/api/providers/custom/stub-lab/models', { model: 'my-model' })
    const after = (await (await r.own('GET', '/api/providers')).json() as any[]).find((p) => p.id === 'stub-lab')
    assert.deepEqual(after.models.map((m: any) => m.id), ['stub-lab:my-model'])
  } finally { s.close(); r.close() }
})
