import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { retrievalContract } from '../../slots.contract.js'
import type { Retrieval } from '../../slots.js'
import { CAP, chunk, chunkKindOf } from './chunk.js'
import { FakeEmbedder } from './fake.js'
import { fuse, RagStore, RAG_SCHEMA, type Embedder } from './store.js'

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
test('fuse: a chunk top in both lists comes first', () => {
  const f = fuse([['a', 'b', 'c'], ['d', 'a', 'b']])
  assert.equal(f[0]![0], 'a')
  assert.deepEqual(f.map((x) => x[0]), ['a', 'b', 'd', 'c'])
  assert.equal(fuse([['x', 'y'], ['x', 'z']])[0]![0], 'x')
})
test('store: a bad FTS query falls back instead of throwing; folder filter is case-insensitive', async () => {
  const s = store()
  s.upsert({ id: 'a', owner: 'o', kind: 'file', ref: 'a', title: 'Notes/a.txt', text: 'hello (world) AND "quoted" NEAR', updatedAt: 1 })
  s.upsert({ id: 'b', owner: 'o', kind: 'file', ref: 'b', title: 'Other/b.txt', text: 'hello world', updatedAt: 1 })
  await s.embedPending(10)
  assert.ok((await s.search('"quoted" NEAR( AND', { owners: ['o'] })).length >= 1)
  assert.deepEqual((await s.search('hello', { owners: ['o'], folder: 'notes' })).map((h) => h.docId), ['a'])
})
