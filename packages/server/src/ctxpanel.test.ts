import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CtxPanelResponse, ExactRequest, ManifestItem } from '@boathouse/protocol'
import type { TurnRequest } from './claude.js'
import { contextReport, layout, messageTokens, type Seg } from './context.js'
import { createApp } from './http.js'
import { createFile } from './plugins/files/tools.js'
import { addItems, MANIFEST_MAX } from './plugins/manifest.js'
import { mem } from './plugins/optmem/optmem.js'
import { remember, scrubText, view } from './plugins/ctxpanel/request.js'
import vault from './plugins/vault/index.js'
import { upsert } from './plugins/vault/store.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const seg = (id: string, tokens: number): Seg => ({ id, label: id, group: 'plugin', kind: 'system', tokens })

test('layout: cached prefix fills sources in request order, partial at the boundary', () => {
  const r = layout([seg('a', 100), seg('b', 100), seg('c', 100)], 150, 300)
  assert.equal(r.estimated, 300)
  assert.deepEqual(r.sources.map((s) => s.cachedTokens), [100, 50, 0]) // half of the request was read from cache
})
test('layout: nothing cached before a first reply; never more than the source holds', () => {
  assert.deepEqual(layout([seg('a', 10)], 0, 0).sources.map((s) => s.cachedTokens), [0])
  assert.deepEqual(layout([seg('a', 10), seg('b', 10)], 500, 100).sources.map((s) => s.cachedTokens), [10, 10]) // ratio clamps at 100%
})

test('messageTokens: latest owner message, attachments and history are separate', () => {
  const m = messageTokens([
    { role: 'user', content: 'x'.repeat(400) },
    { role: 'assistant', content: [{ type: 'text', text: 'y'.repeat(400) }] as never },
    { role: 'user', content: [{ type: 'text', text: 'z'.repeat(40) }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] as never },
    { role: 'assistant', content: [{ type: 'text', text: 'ok' }] as never },
  ])
  assert.ok(m.latest > 0 && m.latest < 40, 'the 40-char message is the latest')
  assert.equal(m.attachments, 1500)
  assert.ok(m.history > 200)
})
test('messageTokens: a tool_result user message is not the latest owner message', () => {
  const m = messageTokens([{ role: 'user', content: 'hello' }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'r'.repeat(4000) }] as never }])
  assert.ok(m.latest < 10 && m.results > 900 && m.history < 20)
})

test('contextReport: sources in request order, named per plugin block, free = window - used', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    mem(ctx).append('owner', 'Owner likes tea', 'owner', undefined, 'owner')
    mem(ctx).append(a.id, 'I learned a thing')
    createFile(ctx, a.id, 'notes.md', 'hello '.repeat(50), 'owner')
    ctx.usage.setLast(a.currentSessionId, 'claude-sonnet-4-5', { input: 100, output: 7, cacheRead: 900, cacheWrite: 0, serverTools: 0 })
    const r = await contextReport(ctx, a)
    const ids = r.sources!.map((s) => s.label)
    assert.deepEqual(ids.slice(0, 2), ['Tools (always loaded)', 'System persona'])
    for (const l of ['Shared memory', 'Memory', 'Files inlined', 'Conversation', 'Latest message']) assert.ok(ids.includes(l), l)
    assert.ok(ids.indexOf('Shared memory') < ids.indexOf('Memory') && ids.indexOf('Memory') < ids.indexOf('Files inlined'), 'prompt order')
    assert.equal(r.free, r.window - r.used)
    assert.equal(r.sources!.reduce((n, s) => n + s.tokens, 0), r.estimated)
    assert.deepEqual(r.lastTurn, { input: 100, output: 7, cacheRead: 900, cacheWrite: 0 })
    assert.ok(r.sources![0]!.cachedTokens > 0, 'tools are in the cached prefix')
    assert.deepEqual(r.breakpoints, ['tools:hot', 'system'])
  } finally { cleanup() }
})

test('manifest: injected memory and files, opened file; stored with the chat and served', async () => {
  const fake = new FakeClaude([[text('reading'), toolUse('t1', 'file_read', { id: 'F' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(fake)
  try {
    const a = ctx.agents.ensureMain()
    const f = createFile(ctx, a.id, 'plan.md', 'step one', 'owner')
    fake.script[0] = [text('reading'), toolUse('t1', 'file_read', { id: f.id })]
    mem(ctx).append(a.id, 'Remember the milk')
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(a.id)
    const app = createApp(ctx, 'tok')
    const p = (await (await app.request(`/api/agents/${a.id}/ctxpanel`, { headers: H })).json()) as CtxPanelResponse
    const key = (i: ManifestItem) => `${i.how}:${i.kind}:${i.label}`
    assert.deepEqual(p.manifest.map(key).sort(), ['injected:file:plan.md', 'injected:memory:Remember the milk', 'opened:file:plan.md'].sort())
    assert.ok(p.manifest.every((i) => i.plugin) && JSON.stringify(p.manifest).length < 600, 'ids and labels only')
    assert.equal(p.hasRequest, true)
  } finally { cleanup() }
})

test('manifest does not touch the prompt: system blocks and tools are the same with and without a manifest', async () => {
  const one = async () => {
    const fake = new FakeClaude([[text('ok')]])
    const { ctx, cleanup } = makeCtx(fake)
    try {
      const a = ctx.agents.ensureMain()
      mem(ctx).append(a.id, 'A memory')
      await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm1', text: 'hi' })
      await ctx.loop.idle(a.id)
      return JSON.stringify([fake.calls[0]!.system, fake.calls[0]!.tools])
    } finally { cleanup() }
  }
  assert.equal(await one(), await one())
  assert.ok(!(await one()).includes('manifest'))
})

test('addItems: de-duplicates and caps', () => {
  const m: ManifestItem[] = []
  addItems(m, [{ kind: 'file', id: '1', label: 'a', how: 'opened' }, { kind: 'file', id: '1', label: 'a', how: 'opened' }])
  assert.equal(m.length, 1)
  addItems(m, Array.from({ length: 200 }, (_, i) => ({ kind: 'x', id: String(i), label: 'l', how: 'opened' as const })))
  assert.equal(m.length, MANIFEST_MAX)
})

test('scrub: vault values (all forms), API keys and token shapes never reach the view; placeholders stay', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    await vault.migrate!(ctx)
    upsert(ctx, { name: 'gh', kind: 'api_key', value: 'ghp_SuperSecretValue1234567890', tools: ['box_shell'] })
    process.env.TEST_CTXPANEL_API_KEY = 'envsecret-value-123456'
    const req = {
      model: 'm', system: [{ type: 'text', text: 'sys {{vault:gh}}' }], tools: [],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'use {{vault:gh}}' }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: `leak ghp_SuperSecretValue1234567890 and ${Buffer.from('ghp_SuperSecretValue1234567890').toString('base64')} and envsecret-value-123456 and sk-ant-api03-abcdefghijklmnop1234 and Bearer abcdefghijklmnop12345678` }] },
      ],
    } as unknown as TurnRequest
    const out = JSON.stringify(view(ctx, req, 1))
    for (const bad of ['ghp_SuperSecret', 'envsecret-value', 'sk-ant-api03', 'abcdefghijklmnop1234', Buffer.from('ghp_SuperSecretValue1234567890').toString('base64')]) assert.ok(!out.includes(bad), bad)
    assert.ok(out.includes('{{vault:gh}}'))
    assert.equal(scrubText(ctx, 'plain text'), 'plain text')
  } finally { delete process.env.TEST_CTXPANEL_API_KEY; cleanup() }
})

test('view: long tool results are cut until full=1; owner text and system stay whole', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const long = 'line\n'.repeat(1000)
    const req = { model: 'm', system: [{ type: 'text', text: long }], tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: long }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: long }] }] } as unknown as TurnRequest
    const cut = view(ctx, req, 1)
    assert.equal(cut.truncated, 1)
    assert.match(JSON.stringify(cut.messages[1]), /more characters/)
    assert.equal(((cut.system[0] as { text: string }).text).length, long.length)
    assert.equal(((cut.messages[0] as { content: { text: string }[] }).content[0]!.text).length, long.length)
    const all = view(ctx, req, 1, true)
    assert.equal(all.truncated, 0)
    assert.ok(!JSON.stringify(all).includes('more characters'))
  } finally { cleanup() }
})

test('exact request: served after a turn, 404 before', async () => {
  const fake = new FakeClaude([[text('ok')]])
  const { ctx, cleanup } = makeCtx(fake)
  try {
    const a = ctx.agents.ensureMain()
    const app = createApp(ctx, 'tok')
    assert.equal((await app.request(`/api/agents/${a.id}/ctxpanel/request`, { headers: H })).status, 404)
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm1', text: 'hello there' })
    await ctx.loop.idle(a.id)
    const r = (await (await app.request(`/api/agents/${a.id}/ctxpanel/request`, { headers: H })).json()) as ExactRequest
    assert.equal(r.model, fake.calls[0]!.model)
    assert.match(JSON.stringify(r.messages), /hello there/)
    assert.equal(r.system.length, fake.calls[0]!.system.length)
    remember(ctx, 'other', fake.calls[0]!) // a different chat's request never answers this one
    assert.equal((await app.request('/api/agents/nope/ctxpanel/request', { headers: H })).status, 404)
  } finally { cleanup() }
})

test('scope: a chat can turn memory, files, index and tool search off; other chats and the Bot are unaffected', async () => {
  const fake = new FakeClaude([[text('1')], [text('2')]])
  const { ctx, cleanup } = makeCtx(fake)
  try {
    const a = ctx.agents.ensureMain()
    mem(ctx).append('owner', 'Owner likes tea', 'owner', undefined, 'owner')
    mem(ctx).append(a.id, 'Own memory line')
    createFile(ctx, a.id, 'notes.md', 'FILE BODY HERE', 'owner')
    const app = createApp(ctx, 'tok')
    const put = async (body: unknown) => app.request(`/api/agents/${a.id}/ctxpanel/scope`, { method: 'PUT', headers: H, body: JSON.stringify(body) })
    assert.equal((await put({ ownWakeLines: 5 })).status, 400) // only "off" or inherit
    const res = (await (await put({ ownWakeLines: 0, sharedWakeLines: 0, filesInlineTokens: 0, toolSearch: 'off' })).json()) as CtxPanelResponse
    assert.deepEqual(res.scope, { ownWakeLines: 0, sharedWakeLines: 0, filesInlineTokens: 0, toolSearch: 'off' })
    assert.equal(res.effective.toolSearch, 'off')
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(a.id)
    const sys1 = fake.calls[0]!.system.map((b) => b.text).join('\n')
    assert.ok(!sys1.includes('Own memory line') && !sys1.includes('Owner likes tea') && !sys1.includes('FILE BODY HERE'))
    assert.ok(ctx.agents.get(a.id)!.context === undefined, 'the Bot itself is untouched')
    const rep = await contextReport(ctx, ctx.agents.get(a.id)!)
    assert.ok(!rep.sources!.some((s) => s.label === 'Shared memory'))
    // back on: null removes the override
    const back = (await (await put({ ownWakeLines: null, sharedWakeLines: null, filesInlineTokens: null, toolSearch: null })).json()) as CtxPanelResponse
    assert.deepEqual(back.scope, {})
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm2', text: 'again' })
    await ctx.loop.idle(a.id)
    const sys2 = fake.calls[1]!.system.map((b) => b.text).join('\n')
    assert.ok(sys2.includes('Own memory line') && sys2.includes('Owner likes tea') && sys2.includes('FILE BODY HERE'))
  } finally { cleanup() }
})

test('scrub: owner token, saved provider key, cookie and authorization headers, ya29 tokens; store is bounded and freed', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const { storeKey } = await import('./providers/keys.js')
    const { forget, recall } = await import('./plugins/ctxpanel/request.js')
    const fs = await import('node:fs'), path = await import('node:path')
    const tok = 'ownertoken-0123456789abcdef'
    fs.writeFileSync(path.join(ctx.cfg.dataRoot, 'server.json'), JSON.stringify({ token: tok }))
    storeKey(ctx, 'openai', 'savedopenaikey-9876543210')
    const out = scrubText(ctx, `${tok} savedopenaikey-9876543210 Cookie: sid=abcdef123456 ya29.a0AfH6SMBxxxxxxxxxxxxxxxxxxxxxx {"Authorization":"Basic dXNlcjpwYXNzd29yZA=="}`)
    for (const bad of [tok, 'savedopenaikey', 'sid=abcdef', 'ya29.a0', 'dXNlcjpw']) assert.ok(!out.includes(bad), bad)
    const big = { model: 'm', system: [], tools: [], effort: 'low', messages: Array.from({ length: 6 }, () => ({ role: 'user', content: 'x'.repeat(1_000_000) })) } as unknown as TurnRequest
    remember(ctx, 's1', big, 'bot1')
    assert.ok(recall(ctx, 's1')!.request.messages.length < 6)
    forget(ctx, 'bot1')
    assert.equal(recall(ctx, 's1'), undefined)
    const MAXC = 16
    for (let i = 0; i < MAXC + 4; i++) remember(ctx, `c${i}`, big, 'b')
    assert.equal(recall(ctx, 'c0'), undefined)
    assert.ok(recall(ctx, `c${MAXC + 3}`))
  } finally { cleanup() }
})
