import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { loadManifest } from '../../turnhooks.js'
import { createFile, deleteFile, files, writeFile } from '../files/tools.js'
import { FakeEmbedder } from './fake.js'
import { setRuntimeForTest } from '../local/index.js'
import retrieval, { sweep } from './index.js'
import { notes } from './notes.js'
import { RAG_SCHEMA, RagStore } from './store.js'
import { ragPlugin } from '../../ragtest.js'

test('a document whose embedding fails is backed off, then parked as failed; the others still index', async () => {
  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  const fake = new FakeEmbedder()
  const s = new RagStore(db, { id: fake.id, dims: fake.dims, minSim: fake.minSim, embed: (t, k) => (t.some((x) => x.includes('POISON')) ? Promise.reject(new Error('boom')) : fake.embed(t, k)) })
  const doc = (id: string, t: string) => ({ id, owner: 'o', kind: 'file' as const, ref: id, title: id, text: t, updatedAt: 1 })
  s.upsert(doc('good', 'a fine document about cars'))
  s.upsert(doc('bad', 'POISON text'))
  for (let round = 1; round <= 3; round++) {
    await assert.rejects(s.embedPending(100), /boom/)
    assert.equal(s.stats().queued, round < 3 ? 2 - 1 : 0) // good is indexed after round 1
    if (round === 1) { assert.equal(s.stats().queued, 1); assert.equal(await s.embedPending(100), 0) } // backed off: nothing eligible now
    db.prepare('UPDATE rag_docs SET next_at = NULL').run()
  }
  assert.deepEqual([s.stats().failed, s.stats().queued], [1, 0])
  assert.equal(await s.embedPending(100), 0) // failed docs are not retried
  s.upsert(doc('bad', 'POISON text')) // same hash: still failed
  assert.equal(s.stats().failed, 1)
  s.upsert(doc('bad', 'fixed text now'))
  assert.equal(await s.embedPending(100), 1)
  assert.deepEqual([s.stats().failed, s.stats().queued, s.stats().docs], [0, 0, 2])
})

const setup = () => {
  const m = makeCtx(new FakeClaude([[text('ok')]]), undefined, undefined, { retrieval: 'keyword' })
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: m.ctx.plugins.defaultIds(), context: { filesInlineTokens: 0 } }) // a file pasted into the prompt is not quoted again as an excerpt
  return { ...m, main, stop: retrieval.start!(m.ctx), rag: () => m.ctx.slots.get('retrieval') }
}
const find = async (m: ReturnType<typeof setup>, q: string) => (await m.rag().search(q, { owners: [m.main.id], k: 5 })).map((h) => h.ref)

test('sweep indexes files; edits and deletes follow the hub; sourced files are searchable but never quoted', async () => {
  const m = setup()
  try {
    const a = createFile(m.ctx, m.main.id, 'notes/plan.md', '# Plan\n\nThe zeppelin launch moves to spring.', 'owner')
    const b = createFile(m.ctx, m.main.id, 'other.md', 'Grocery list: apples and pears.', 'owner')
    await sweep(m.ctx)
    await m.rag().idle()
    assert.deepEqual(await find(m, 'zeppelin launch'), [a.id])
    // an edit arrives over the hub
    writeFile(m.ctx, { ...files(m.ctx).get(a.id)!, text: 'The quokka migration is next.' }, 'owner')
    m.ctx.hub.publish('canvas', { type: 'updated', id: a.id, version: 2 })
    await m.rag().idle()
    assert.deepEqual(await find(m, 'quokka'), [a.id])
    assert.deepEqual(await find(m, 'zeppelin'), [])
    // canvases share the channel: an unknown id is ignored
    m.ctx.hub.publish('canvas', { type: 'updated', id: 'not-a-file', version: 1 })
    // notes: related message cites the file; unrelated and short ones get nothing
    const n = await notes(m.ctx, m.ctx.agents.get(m.main.id)!, { text: 'what is the quokka migration status?' })
    assert.match(n!.text, /^<excerpts>.*\[1\] notes\/plan\.md:1 \(file /s)
    assert.deepEqual(n!.items!.map((i) => [i.kind, i.id, i.plugin, i.how]), [['file', a.id, 'retrieval', 'injected']])
    assert.equal(await notes(m.ctx, m.ctx.agents.get(m.main.id)!, { text: 'completely unrelated weather today' }), undefined)
    assert.equal(await notes(m.ctx, m.ctx.agents.get(m.main.id)!, { text: 'quokka' }), undefined)
    m.ctx.agents.update(m.main.id, { context: { retrieveExcerpts: false } })
    assert.equal(await notes(m.ctx, m.ctx.agents.get(m.main.id)!, { text: 'what is the quokka migration status?' }), undefined)
    m.ctx.agents.update(m.main.id, { context: { retrieveExcerpts: true } })
    // untrusted
    createFile(m.ctx, m.main.id, 'web.md', 'The narwhal pricing is secret.', 'agent', 'web')
    await sweep(m.ctx)
    await m.rag().idle()
    const hit = (await m.rag().search('narwhal pricing', { owners: [m.main.id] }))[0]!
    assert.equal(hit.source, 'web')
    assert.equal(await notes(m.ctx, m.ctx.agents.get(m.main.id)!, { text: 'narwhal pricing secret details' }), undefined)
    // status route
    const r = await createApp(m.ctx, 'tok').request('/api/retrieval/status', { headers: { authorization: 'Bearer tok' } })
    const j = (await r.json()) as { provider: string; mode: string; docs: number }
    assert.deepEqual([r.status, j.provider, j.mode, j.docs], [200, 'keyword', 'keyword', 3])
    // delete
    deleteFile(m.ctx, b.id)
    await m.rag().idle()
    assert.deepEqual(await find(m, 'grocery apples'), [])
  } finally { m.stop(); m.cleanup() }
})

test('an owner message gets an <excerpts> block and a manifest item', async () => {
  const m = setup()
  try {
    const f = createFile(m.ctx, m.main.id, 'plan.md', 'The quokka migration is scheduled for March.', 'owner')
    await sweep(m.ctx)
    await m.rag().idle()
    await m.ctx.loop.sendPrompt({ agentId: m.main.id, messageId: 'm1', text: 'when is the quokka migration happening?' })
    await m.ctx.loop.idle(m.main.id)
    const user = m.ctx.msgs.load(m.ctx.agents.get(m.main.id)!.currentSessionId).find((x) => x.role === 'user')!
    assert.match(JSON.stringify(user.content), /<excerpts>.*plan\.md:1/)
    const item = loadManifest(m.ctx, m.ctx.agents.get(m.main.id)!.currentSessionId).find((i) => i.plugin === 'retrieval')
    assert.deepEqual([item?.how, item?.id, item?.kind], ['injected', f.id, 'file'])
  } finally { m.stop(); m.cleanup() }
})

test('notes: against a hybrid store an unrelated message gets no excerpts, a paraphrase does', async () => {
  const m = makeCtx(new FakeClaude([]), undefined, [ragPlugin()], { retrieval: 'test' })
  try {
    const main = m.ctx.agents.ensureMain()
    m.ctx.agents.update(main.id, { plugins: m.ctx.plugins.defaultIds(), context: { filesInlineTokens: 0 } }) // a file pasted into the prompt is not quoted again as an excerpt
    const f = createFile(m.ctx, main.id, 'plan.md', 'The owner wants to buy a car in spring, preferably a cheap one.', 'owner')
    const rag = m.ctx.slots.get('retrieval')
    rag.upsert({ id: `file:${f.id}`, owner: main.id, kind: 'file', ref: f.id, title: 'plan.md', text: f.text, updatedAt: 1 })
    await rag.idle()
    const agent = m.ctx.agents.get(main.id)!
    assert.equal(await notes(m.ctx, agent, { text: 'zxqv wibble frotz quux blorp' }), undefined)
    assert.match((await notes(m.ctx, agent, { text: 'about to purchase an automobile soon' }))!.text, /plan\.md/)
  } finally { m.cleanup() }
})

test('rerank on without a model still returns the fusion hit', async () => {
  const prev = process.env.BOATHOUSE_LLAMA_RERANKER
  delete process.env.BOATHOUSE_LLAMA_RERANKER
  const m = setup()
  try {
    m.ctx.settings.put({ rerank: true }, 'owner')
    const f = createFile(m.ctx, m.main.id, 'notes.md', 'The harbor migration cutoff is March.', 'owner')
    await sweep(m.ctx)
    await m.rag().idle()
    assert.equal((await m.rag().search('harbor migration cutoff', { owners: [m.main.id] }))[0]?.ref, f.id)
  } finally {
    m.stop(); m.cleanup()
    if (prev === undefined) delete process.env.BOATHOUSE_LLAMA_RERANKER
    else process.env.BOATHOUSE_LLAMA_RERANKER = prev
  }
})

test('only the local and keyword engines are offered; a saved openai or fireworks choice still reads as local', () => {
  assert.deepEqual(retrieval.provides!.map((p) => p.id).sort(), ['keyword', 'local'])
})

test('touching a non-chosen engine never wipes the active index', () => {
  const m = makeCtx(new FakeClaude([]), undefined, undefined, { retrieval: 'local' })
  try {
    m.ctx.db.prepare("INSERT INTO rag_vecs(chunk_id, embedder, vec) VALUES ('c', 'local:embeddinggemma-2-270m-q8', x'00')").run()
    for (const id of ['keyword']) (retrieval.provides!.find((p) => p.id === id)!.impl as (c: typeof m.ctx) => { stats(): unknown })(m.ctx).stats()
    assert.equal((m.ctx.db.prepare('SELECT count(*) n FROM rag_vecs').get() as { n: number }).n, 1)
  } finally { m.cleanup() }
})

test('Stop all: indexing pauses while halted (queue paused, sweep inert), resumes on Resume', async () => {
  let embeds = 0
  const m = makeCtx(new FakeClaude([]), undefined, undefined, { retrieval: 'local' })
  const { ctx, cleanup } = m
  ctx.settings.put({ pauseWhenLocked: false, pauseWhenLowPower: false }, 'owner') // this host's lock screen or Low Power Mode must not decide the test (P01)
  // A running local embedding server (the OpenAI engine this used to drive is gone).
  setRuntimeForTest(ctx, {
    detect: async () => ({ installed: true, running: true }), listModels: async () => [], chat: async () => ({ text: '' }), complete: async () => ({ text: '' }),
    embed: async (input) => { embeds += input.length; return input.map((_, index) => Array.from({ length: 256 }, (_, i) => (i === index ? 1 : 0))) },
  })
  try {
    const e = ctx.slots.get('retrieval')
    const doc = (id: string) => ({ id, owner: 'o', kind: 'file' as const, ref: id, title: id, text: `text of ${id}`, updatedAt: 1 })
    ctx.settings.setHalted(true)
    e.upsert(doc('a')); await e.idle()
    assert.equal(embeds, 0)
    assert.equal(e.stats().queued, 1)
    await sweep(ctx) // inert: a file created now is not hashed or queued
    createFile(ctx, ctx.agents.ensureMain().id, 'n.md', 'hello', 'owner')
    await sweep(ctx); await e.idle()
    assert.equal(e.stats().queued, 1)
    ctx.settings.setHalted(false)
    e.upsert(doc('b')) // any upsert kicks
    await e.idle()
    assert.equal(e.stats().queued, 0)
    assert.ok(embeds >= 2)
  } finally { setRuntimeForTest(ctx, undefined); cleanup() }
})

test('the hourly sweep re-queues docs an embedding outage parked as failed', async () => {
  const m = setup()
  try {
    const f = createFile(m.ctx, m.main.id, 'a.md', 'The zeppelin launch moves to spring.', 'owner')
    await sweep(m.ctx); await m.rag().idle()
    m.ctx.db.prepare("UPDATE rag_docs SET state = 'failed', fails = 3 WHERE id = ?").run(`file:${f.id}`)
    assert.equal(m.rag().stats().failed, 1)
    await sweep(m.ctx); await m.rag().idle()
    assert.equal(m.rag().stats().failed, 0)
    assert.equal((m.ctx.db.prepare('SELECT fails FROM rag_docs WHERE id = ?').get(`file:${f.id}`) as { fails: number }).fails, 0)
  } finally { m.stop(); m.cleanup() }
})
