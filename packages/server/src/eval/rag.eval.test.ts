import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeEmbedder } from '../plugins/retrieval/fake.js'
import { RANK_ORDER, localAvailable, rankOrder, runEval, runLocal, table } from './rag.js'

test('rank set: importance, then recency, then use-count; a missing or failed reranker keeps that order', async () => {
  assert.deepEqual(await rankOrder(), RANK_ORDER)
  assert.deepEqual(await rankOrder(async () => null), RANK_ORDER)
  assert.deepEqual(await rankOrder(async () => { throw new Error('reranker down') }), RANK_ORDER)
  assert.deepEqual(await rankOrder(async () => [0, 0, 0, 1]), ['rank-old', 'rank-important', 'rank-fresh', 'rank-used'])
})

test('eval (fake embedder): hybrid beats keyword on paraphrases without hurting keyword questions', async () => {
  const keyword = await runEval(undefined, {}, 'keyword'), hybrid = await runEval(new FakeEmbedder(), {}, 'hybrid-fake')
  console.log('\n' + table([keyword, hybrid]))
  assert.ok(keyword.keywordR5 >= 0.9, `keyword keywordR5 ${keyword.keywordR5}`)
  assert.ok(hybrid.keywordR5 >= keyword.keywordR5 - 0.05, `hybrid keywordR5 ${hybrid.keywordR5}`)
  assert.ok(hybrid.paraphraseR5 > keyword.paraphraseR5, `paraphraseR5 ${hybrid.paraphraseR5} vs ${keyword.paraphraseR5}`)
  assert.ok(keyword.isolationOk && hybrid.isolationOk)
})

test('eval (local engine): only with BOATHOUSE_EVAL_LOCAL and a llama-server that runs EmbeddingGemma 2', { skip: !process.env.BOATHOUSE_EVAL_LOCAL || !localAvailable() }, async () => {
  const rows = await runLocal()
  console.log('\n' + table(rows))
  const r = rows[0]!
  assert.ok(r.recallAt5 >= 0.85, `recallAt5 ${r.recallAt5}`)
  assert.ok(r.paraphraseR5 >= 0.75, `paraphraseR5 ${r.paraphraseR5}`)
  assert.ok(r.isolationOk)
})
