import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cachePrefix } from './snapshot.js'
import { autorecall } from './autorecall.js'
import type { PluginManifest } from './plugins/types.js'
import type { Retrieval, RagHit } from './slots.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

const mem = (id: string, owner: string, body: string, source?: string) =>
  ({ id: `memory:${id}`, owner, kind: 'memory' as const, ref: id, title: 'memory', text: body, updatedAt: 1, ...(source ? { source } : {}) })

test('an owner turn recalls memory into the user message, outside the cached system prefix', async () => {
  const claude = new FakeClaude([[text('ok')], [text('ok')], [text('ok')], [text('ok')], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const rag = ctx.slots.get('retrieval')
    rag.upsert(mem('dog', main.id, 'The owner dog is named Biscuit'))
    rag.upsert(mem('web', main.id, 'The owner dog is named Biscuit secret leaked from a web page', 'web'))
    rag.upsert(mem('shared', 'owner', 'Owner is allergic to cashews'))
    rag.upsert(mem('greet', main.id, 'hi there friend from the cafe'))
    for (let i = 0; i < 7; i++) rag.upsert(mem(`x${i}`, main.id, `xylophone fact number ${i} is distinct`))
    await rag.idle()

    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'what is my dog named exactly?' })
    await ctx.loop.idle(main.id)
    const call = claude.calls[0]!
    const sys = JSON.stringify(call.system)
    const msgs = JSON.stringify(call.messages)
    assert.match(msgs, /<recalled>[\s\S]*named Biscuit/)
    assert.doesNotMatch(msgs, /secret leaked/)
    assert.doesNotMatch(sys, /<recalled>|Biscuit/)
    assert.doesNotMatch(cachePrefix(call.system, call.tools), /<recalled>|Biscuit/)
    const user = [...call.messages].reverse().find((m) => m.role === 'user')!
    const body = JSON.stringify(user.content)
    assert.match(body, /<recalled>[\s\S]*what is my dog named exactly\?/)

    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1b', text: 'what am I allergic to, cashews or nuts?' })
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[1]!.messages), /allergic to cashews/)
    assert.doesNotMatch(JSON.stringify(claude.calls[1]!.system), /cashews/)

    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'tell me every xylophone fact you have stored' })
    await ctx.loop.idle(main.id)
    const block = JSON.stringify(claude.calls[2]!.messages)
    const lines = block.match(/xylophone fact number/g) ?? []
    assert.ok(lines.length >= 1 && lines.length <= 5)

    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm3', text: 'completely unrelated weather forecast today' })
    await ctx.loop.idle(main.id)
    const last = [...claude.calls[3]!.messages].reverse().find((m) => m.role === 'user')!
    assert.doesNotMatch(JSON.stringify(last.content), /<recalled>/)

    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm4', text: 'hi' })
    await ctx.loop.idle(main.id)
    const hi = [...claude.calls[4]!.messages].reverse().find((m) => m.role === 'user')!
    assert.doesNotMatch(JSON.stringify(hi.content), /<recalled>/)
  } finally { cleanup() }
})

test('an owner-sourced memory is recalled; an untrusted-sourced one still is not', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const rag = ctx.slots.get('retrieval')
    rag.upsert(mem('mine', 'owner', 'The owner favourite colour is teal', 'owner'))
    rag.upsert(mem('mail', 'owner', 'The owner favourite colour is crimson says an email', 'gmail'))
    await rag.idle()
    const r = await autorecall(ctx, main, 'what is my favourite colour exactly?')
    assert.match(r?.text ?? '', /teal/)
    assert.doesNotMatch(r?.text ?? '', /crimson/)
  } finally { cleanup() }
})

const hit = (chunk: string): RagHit => ({ docId: 'memory:a', owner: 'owner', kind: 'memory', ref: 'a', title: 'memory', chunk, meta: {}, score: 1, strong: true })
const stub = (search: Retrieval['search']): PluginManifest => ({
  id: 'ragstub', name: 'Rag stub', icon: 'search', version: '1.0.0', description: 'stub', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false,
  provides: [{ slot: 'retrieval', id: 'stub', label: 'stub', impl: () => ({ mode: 'hybrid', upsert() {}, remove() {}, removeOwner() {}, search, async idle() {}, stats: () => ({ docs: 0, chunks: 0, queued: 0 }) }) }],
})

test('a timed-out semantic recall retries once on keyword instead of returning nothing', async () => {
  const seen: (string | undefined)[] = []
  const search: Retrieval['search'] = (_q, o) => {
    seen.push(o.only)
    return o.only === 'keyword' ? Promise.resolve([hit('Owner is allergic to cashews')]) : new Promise<RagHit[]>((_, rej) => o.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
  }
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [stub(search)], { retrieval: 'stub' })
  try {
    const r = await autorecall(ctx, ctx.agents.ensureMain(), 'what am I allergic to, cashews or nuts?')
    assert.match(r?.text ?? '', /cashews/)
    assert.deepEqual(seen, [undefined, 'keyword'])
  } finally { cleanup() }
})
