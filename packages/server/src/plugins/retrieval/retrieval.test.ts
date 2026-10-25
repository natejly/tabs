import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { retrievalContract } from '../../slots.contract.js'
import type { Retrieval } from '../../slots.js'
import { CAP, chunk, chunkKindOf } from './chunk.js'
import { FakeEmbedder } from './fake.js'
import { combine, ensureRankColumns, rankBoost, RagStore, RAG_SCHEMA, type Embedder } from './store.js'

const store = (embedder?: Embedder) => {
  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  return new RagStore(db, embedder)
}
const wrap = (embedder?: Embedder): Retrieval => {
  const s = store(embedder)
  return {
    mode: embedder ? 'hybrid' : 'keyword',
    upsert: (d) => s.upsert(d), remove: (id) => s.remove(id), removeOwner: (o) => s.removeOwner(o),
    search: (q, o) => s.search(q, o),
    async idle() { while ((await s.embedPending(100)) > 0); },
    stats: () => s.stats(),
  }
}
retrievalContract('keyword', () => wrap())
retrievalContract('hybrid-fake', () => wrap(new FakeEmbedder()))

test('chunkKindOf maps names', () => {
  assert.equal(chunkKindOf('a/b.md'), 'markdown')
  assert.equal(chunkKindOf('x.PDF'), 'pdf')
  assert.equal(chunkKindOf('x.docx'), 'docx')
  assert.equal(chunkKindOf('x.csv'), 'sheet')
  assert.equal(chunkKindOf('x.ts'), 'code')
  assert.equal(chunkKindOf('x.txt'), 'text')
  assert.equal(chunkKindOf('whatever', 'xlsx'), 'sheet')
})
test('chunk: 1-char text gives one chunk, empty gives none', () => {
  for (const k of ['text', 'markdown', 'pdf', 'docx', 'sheet', 'code', 'transcript', 'memory'] as const) assert.equal(chunk(k, 't', 'x').length, 1, k)
  assert.equal(chunk('text', 't', '').length, 0)
})
test('chunk: markdown prepends the heading path and tracks original line numbers', () => {
  const md = '# Top\n\nintro\n\n## Sub\n\nbody line\n\n# Other\n\nlast'
  const c = chunk('markdown', 't', md)
  assert.deepEqual(c.map((x) => x.text), ['Top: intro', 'Top > Sub: body line', 'Other: last'])
  assert.deepEqual(c.map((x) => x.meta), [{ line: 3, heading: 'Top' }, { line: 7, heading: 'Top > Sub' }, { line: 11, heading: 'Other' }])
})
test('chunk: pdf meta carries the page', () => {
  const c = chunk('pdf', 't', '--- page 1 ---\nfirst\n\n--- page 2 ---\nsecond')
  assert.deepEqual(c.map((x) => x.meta), [{ page: 1, line: 2 }, { page: 2, line: 5 }])
})
test('chunk: sheet repeats the header and splits at sheet markers', () => {
  const rows = Array.from({ length: 45 }, (_, i) => `| r${i} | ${i} |`)
  const c = chunk('sheet', 't', ['## One', '| a | b |', '|---|---|', ...rows, '## Two', '| c |', '|---|', '| z |'].join('\n'))
  assert.equal(c.length, 4)
  for (const x of c) assert.match(x.text, /^\| (a \| b|c) \|\n\|---\|/)
  assert.equal(c[0]!.text.split('\n').length, 22)
  assert.deepEqual(c.map((x) => x.meta.sheet), ['One', 'One', 'One', 'Two'])
  assert.equal(c[1]!.meta.line, 24)
})
test('chunk: plain CSV repeats its first row as the header', () => {
  const rows = Array.from({ length: 45 }, (_, i) => `r${i},${i}`)
  const c = chunk('sheet', 't', ['name,qty', ...rows].join('\n'))
  assert.equal(c.length, 3)
  for (const x of c) assert.match(x.text, /^name,qty\n/)
  assert.equal(c[1]!.meta.line, 22)
})
test('chunk: code windows stay within 60 lines and cut at definitions', () => {
  const lines = Array.from({ length: 150 }, (_, i) => (i % 25 === 0 ? `function f${i}() {` : `  x${i}()`))
  const c = chunk('code', 't', lines.join('\n'))
  assert.ok(c.length >= 3)
  for (const x of c) assert.ok(x.text.split('\n').length <= 60)
  assert.ok(c.slice(1).every((x) => x.text.startsWith('function')))
  assert.equal(c[0]!.meta.line, 1)
})
test('chunk: transcript windows break at ~2 minutes with t0 in ms', () => {
  const t = ['[00:00] Me: hello', '[01:00] Them: hi', '[02:05] Me: later', '[02:30] Them: ok'].join('\n')
  const c = chunk('transcript', 't', t)
  assert.deepEqual(c.map((x) => x.meta), [{ t0: 0, line: 1 }, { t0: 125000, line: 3 }])
})
test('chunk: the hard cap is never exceeded', () => {
  const big = 'word '.repeat(3000)
  for (const k of ['text', 'markdown', 'pdf', 'docx', 'code', 'transcript', 'sheet'] as const) {
    for (const c of chunk(k, 't', k === 'markdown' ? '# A very long heading\n\n' + big : big)) assert.ok(c.text.length <= CAP, `${k} ${c.text.length}`)
  }
  assert.deepEqual(chunk('text', 't', 'same input ' + big), chunk('text', 't', 'same input ' + big))
})
test('rank boost stays under the phrase gap: importance, then recency, then use-count', () => {
  const now = Date.now(), old = now - 400 * 86_400_000
  const imp = rankBoost({ updatedAt: old, importance: 1, uses: 0 }, now)
  const fresh = rankBoost({ updatedAt: now, importance: 0, uses: 0 }, now)
  const used = rankBoost({ updatedAt: old, importance: 0, uses: 20 }, now)
  const stale = rankBoost({ updatedAt: old, importance: 0, uses: 0 }, now)
  assert.ok(imp > fresh && fresh > used && used > stale)
  assert.ok(1.2 > 1.1 + rankBoost({ updatedAt: now, importance: 1, uses: 100 }, now))
})

test('older rag_docs gain importance and uses; a returned memory counts a use, a file does not', async () => {
  const bare = new Database(':memory:')
  bare.exec('CREATE TABLE rag_docs(id TEXT PRIMARY KEY, owner TEXT, kind TEXT, ref TEXT, title TEXT, hash TEXT, embedder TEXT, source TEXT, updated_at INTEGER, state TEXT, fails INTEGER DEFAULT 0, next_at INTEGER)')
  for (const s of RAG_SCHEMA.slice(1)) bare.exec(s)
  ensureRankColumns(bare)
  const cols = (bare.prepare('PRAGMA table_info(rag_docs)').all() as { name: string }[]).map((c) => c.name)
  assert.ok(cols.includes('importance') && cols.includes('uses'))
  bare.close()

  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  const s = new RagStore(db)
  const doc = (id: string, kind: 'memory' | 'file', extra: { importance?: number; uses?: number } = {}) => s.upsert({ id, owner: 'o', kind, ref: id, title: id, text: 'quokka sanctuary', updatedAt: 1, ...extra })
  doc('m', 'memory', { uses: 2 })
  doc('f', 'file')
  await s.search('quokka sanctuary', { owners: ['o'] })
  const uses = (id: string) => (db.prepare('SELECT uses FROM rag_docs WHERE id = ?').get(id) as { uses: number }).uses
  assert.equal(uses('m'), 3)
  assert.equal(uses('f'), 0)
  doc('m', 'memory', { importance: 0.8 })
  assert.equal((db.prepare('SELECT importance, uses FROM rag_docs WHERE id = ?').get('m') as { importance: number; uses: number }).importance, 0.8)
  assert.equal(uses('m'), 3)
})

test('a reranker that fails leaves the fusion order; one that scores reorders the top hits', async () => {
  const text = 'Harbor migration cutoff is March.'
  const ids = async (rerank?: (q: string, docs: string[]) => Promise<number[] | null>) => {
    const db = new Database(':memory:')
    for (const s of RAG_SCHEMA) db.exec(s)
    const store = new RagStore(db, undefined, () => true, rerank)
    for (const id of ['a', 'b']) store.upsert({ id, owner: 'o', kind: 'memory', ref: id, title: 'memory', text, updatedAt: 1 })
    return (await store.search('Harbor migration cutoff', { owners: ['o'] })).map((h) => h.docId)
  }
  const base = await ids()
  assert.deepEqual(await ids(async () => { throw new Error('down') }), base)
  assert.deepEqual(await ids(async () => null), base)
  assert.deepEqual(await ids(async () => [0, 1]), [base[1], base[0]])
})

test('combine: semantic top beats a noisy keyword top; phrase hits lead; both lists beat one', () => {
  const kw = (id: string, score: number, phrase = false) => ({ id, score, phrase })
  const sem: [string, number][] = [['s1', 0.9], ...Array.from({ length: 8 }, (_, i): [string, number] => [`m${i}`, 0.6 - i * 0.01]), ['n', 0.5]]
  assert.equal(combine([kw('n', 5), kw('z', 1)], sem)[0]![0], 's1')
  assert.equal(combine([kw('p', 1, true), kw('z', 5)], sem)[0]![0], 'p')
  const both = combine([kw('b', 5), kw('k', 5)], [['b', 0.9], ['s', 0.9]])
  assert.equal(both[0]![0], 'b')
  assert.equal(combine([kw('x', 2), kw('y', 1)])[0]![0], 'x')
})
test('store: a bad FTS query falls back instead of throwing; folder filter is case-insensitive', async () => {
  const s = store()
  s.upsert({ id: 'a', owner: 'o', kind: 'file', ref: 'a', title: 'Notes/a.txt', text: 'hello (world) AND "quoted" NEAR', updatedAt: 1 })
  s.upsert({ id: 'b', owner: 'o', kind: 'file', ref: 'b', title: 'Other/b.txt', text: 'hello world', updatedAt: 1 })
  await s.embedPending(10)
  assert.ok((await s.search('"quoted" NEAR( AND', { owners: ['o'] })).length >= 1)
  assert.deepEqual((await s.search('hello', { owners: ['o'], folder: 'notes' })).map((h) => h.docId), ['a'])
})

test('keyword search ignores stopwords but still matches an exact phrase of them', async () => {
  const s = store()
  const d = (id: string, text: string) => ({ id, owner: 'o', kind: 'file' as const, ref: id, title: id, text, updatedAt: 1 })
  s.upsert(d('stops', 'what is the best of all that you have'))
  s.upsert(d('real', 'the quokka sanctuary'))
  assert.deepEqual((await s.search('what is the quokka', { owners: ['o'] })).map((h) => h.ref), ['real'])
  assert.deepEqual((await s.search('out of office', { owners: ['o'] })).length, 0)
  s.upsert(d('ooo', 'I am out of office today'))
  assert.deepEqual((await s.search('out of office', { owners: ['o'] })).map((h) => h.ref), ['ooo'])
})

test('only: semantic returns nothing for a keyword-only store', async () => {
  const s = store()
  s.upsert({ id: 'a', owner: 'o', kind: 'file', ref: 'a', title: 'a', text: 'quokka', updatedAt: 1 })
  assert.equal((await s.search('quokka', { owners: ['o'], only: 'semantic' })).length, 0)
  assert.equal((await s.search('quokka', { owners: ['o'], only: 'keyword' })).length, 1)
})

test('relevance cutoff: a nonsense query gets no semantic-only hits; a paraphrase is strong', async () => {
  const s = store(new FakeEmbedder())
  const d = (id: string, text: string) => s.upsert({ id, owner: 'o', kind: 'file', ref: id, title: id, text, updatedAt: 1 })
  d('car', 'I want to buy a car in spring')
  d('nut', 'Allergic to peanuts and shellfish')
  while ((await s.embedPending(100)) > 0);
  assert.deepEqual(await s.search('zxqv wibble frotz', { owners: ['o'] }), [])
  const [h] = await s.search('purchase an automobile', { owners: ['o'] })
  assert.equal(h!.ref, 'car')
  assert.ok(h!.sim! >= 0.2 + 0.08 && h!.strong && !h!.kw)
})

test('search does not wait on a cold embedder: keyword-only, embed never called', async () => {
  const db = new Database(':memory:')
  for (const x of RAG_SCHEMA) db.exec(x)
  const fake = new FakeEmbedder()
  let cold = false, calls = 0
  const s = new RagStore(db, { id: fake.id, dims: fake.dims, minSim: fake.minSim, ready: () => !cold, embed: (t, k) => (calls++, fake.embed(t, k)) })
  s.upsert({ id: 'a', owner: 'o', kind: 'file', ref: 'a', title: 'a.md', text: 'the zeppelin launch', updatedAt: 1 })
  await s.embedPending(10)
  cold = true
  const before = calls
  assert.deepEqual((await s.search('zeppelin', { owners: ['o'] })).map((h) => h.docId), ['a'])
  assert.equal(calls, before)
})
