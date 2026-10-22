import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { FakeEmbedder } from './fake.js'
import { RAG_SCHEMA, RagStore } from './store.js'

test('one index per provider: a non-chosen store never writes vectors; switching drops the other index and re-embeds', async () => {
  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  const fake = new FakeEmbedder()
  const A = { id: 'a', dims: fake.dims, minSim: fake.minSim, embed: (t: string[], k: 'query' | 'document') => fake.embed(t, k) }
  const B = { ...A, id: 'b' }
  let cur = 'a'
  const sa = new RagStore(db, A, () => cur === 'a'), sb = new RagStore(db, B, () => cur === 'b')
  const doc = (id: string, t: string) => ({ id, owner: 'o', kind: 'file' as const, ref: id, title: id, text: t, updatedAt: 1 })
  const sem = (s: RagStore) => s.search('automobile', { owners: ['o'], only: 'semantic' }).then((h) => h.map((x) => x.docId))
  const vecs = () => (db.prepare('SELECT DISTINCT embedder FROM rag_vecs ORDER BY 1').all() as { embedder: string }[]).map((r) => r.embedder)

  sa.upsert(doc('d1', 'I want to buy a car'))
  await sa.embedPending(100)
  assert.deepEqual(await sem(sa), ['d1'])
  assert.deepEqual(vecs(), ['a'])

  sb.upsert(doc('d2', 'a cheap vehicle for sale')) // via the inactive engine
  assert.equal(await sb.embedPending(100), 0)
  assert.deepEqual(vecs(), ['a'])
  assert.deepEqual(await sem(sb), [])
  await sa.embedPending(100)
  assert.deepEqual((await sem(sa)).sort(), ['d1', 'd2'])

  cur = 'b'
  assert.equal(sb.reembed(), true)
  assert.deepEqual(vecs(), [])
  assert.deepEqual([sb.stats().queued, await sem(sa), await sem(sb)], [2, [], []]) // fresh index, nothing mixed
  assert.equal((await sb.search('car', { owners: ['o'], only: 'keyword' })).length, 1) // keyword serves meanwhile
  await sb.embedPending(100)
  assert.deepEqual((await sem(sb)).sort(), ['d1', 'd2'])
  assert.deepEqual([vecs(), sb.stats().queued], [['b'], 0])

  sb.upsert(doc('d1', 'I want to buy a car now')) // edit keeps nothing stale, re-embeds under b only
  await sb.embedPending(100)
  cur = 'a'
  assert.equal(sa.reembed(), true)
  assert.deepEqual([vecs(), sa.stats().queued], [[], 2])
  await sa.embedPending(100)
  assert.deepEqual(vecs(), ['a'])
})

test('an existing db with legacy rag_chunks.vec data re-embeds instead of trusting it', async () => {
  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  const fake = new FakeEmbedder()
  const s = new RagStore(db, fake)
  s.upsert({ id: 'd', owner: 'o', kind: 'file', ref: 'd', title: 'd', text: 'buy a car', updatedAt: 1 })
  db.prepare("UPDATE rag_docs SET state = 'indexed'").run() // as an old server left it: indexed, vectors elsewhere
  assert.equal(s.reembed(), true)
  assert.equal(s.stats().queued, 1)
})
