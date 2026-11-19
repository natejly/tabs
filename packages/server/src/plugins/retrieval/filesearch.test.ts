import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createFile } from '../files/tools.js'
import { ragPlugin } from '../../ragtest.js'
import { getRetrieval, keywords, ripgrepRetrieval, setRetrieval, type Retrieval } from './filesearch.js'

const rg = ['/opt/homebrew/bin/rg', '/usr/local/bin/rg', ...(process.env.PATH ?? '').split(':').map((d) => `${d}/rg`)].find((p) => fs.existsSync(p))

function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return fn({ ctx, a: ctx.agents.ensureMain().id }).finally(() => (ctx.scheduler.stop(), cleanup()))
}
const seed = (ctx: Ctx, a: string) => {
  createFile(ctx, a, 'notes/pricing.md', 'Intro\nThe enterprise pricing tier costs more.\nTail', 'owner')
  createFile(ctx, a, 'other.md', 'Unrelated line\nOnly enterprise here\n', 'owner')
  createFile(ctx, a, 'none.md', 'nothing relevant', 'owner')
}

test('keywords: stopwords, short words, cap 6, longest first, dedupe', () => {
  assert.deepEqual(keywords('What about the pricing for Enterprise?'), ['enterprise', 'pricing'])
  assert.deepEqual(keywords('go to it ox ab'), [])
  assert.deepEqual(keywords('alpha alpha betas'), ['alpha', 'betas'])
  const k = keywords('aaa bbbb ccccc dddddd eeeeeee ffffffff ggggggggg hhh')
  assert.equal(k.length, 6)
  assert.equal(k[0], 'ggggggggg')
})

for (const [name, dep] of [['rg', rg ?? undefined], ['js fallback', null]] as const) {
  test(`ripgrepRetrieval (${name}): two-keyword file outranks one-keyword file`, { skip: name === 'rg' && !rg }, () => withCtx(async ({ ctx, a }) => {
    seed(ctx, a)
    const hits = await ripgrepRetrieval(ctx, { rg: dep }).search('enterprise pricing?', { agentId: a })
    assert.deepEqual(hits.map((h) => h.title), ['pricing.md', 'other.md'])
    assert.ok(hits[0]!.score > hits[1]!.score)
    assert.match(hits[0]!.snippet, /enterprise pricing tier/)
    assert.equal(hits[0]!.line, 2)
    assert.equal(hits[0]!.path, 'notes/pricing.md')
    assert.ok(hits[0]!.fileId)
    assert.equal((await ripgrepRetrieval(ctx, { rg: dep }).search('enterprise pricing', { agentId: a, limit: 1 })).length, 1)
  }))
}

test('unknown agent and keywordless query -> []', () => withCtx(async ({ ctx, a }) => {
  assert.deepEqual(await ripgrepRetrieval(ctx).search('pricing', { agentId: 'nope' }), [])
  assert.deepEqual(await ripgrepRetrieval(ctx).search('the and', { agentId: a }), [])
}))

test('setRetrieval override wins and clears', () => withCtx(async ({ ctx }) => {
  const r: Retrieval = { search: async () => [] }
  setRetrieval(ctx, r)
  assert.equal(getRetrieval(ctx), r)
  setRetrieval(ctx, undefined)
  assert.notEqual(getRetrieval(ctx), r)
}))

test('a registered retrieval slot provider is used and mapped', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [ragPlugin()], { retrieval: 'test' })
  try {
    const a = ctx.agents.ensureMain().id
    const f = createFile(ctx, a, 'notes/pricing.md', 'x', 'owner')
    ctx.slots.get('retrieval').upsert({ id: 'file:gone', owner: a, kind: 'file', ref: 'gone', title: 'gone.md', text: 'The enterprise pricing tier is deleted.', updatedAt: Date.now() })
    ctx.slots.get('retrieval').upsert({ id: 'file:f1', owner: a, kind: 'file', ref: f.id, title: 'notes/pricing.md', text: 'The enterprise pricing tier costs more.', updatedAt: Date.now() })
    await ctx.slots.get('retrieval').idle()
    const hits = await getRetrieval(ctx).search('enterprise pricing tier', { agentId: a })
    assert.equal(hits.length, 1)
    assert.equal(hits[0]!.title, 'pricing.md')
    assert.equal(hits[0]!.path, 'notes/pricing.md')
    assert.equal(hits[0]!.fileId, f.id)
    assert.equal(hits[0]!.agentId, a)
    assert.equal(typeof hits[0]!.strong, 'boolean')
    assert.match(hits[0]!.snippet, /enterprise pricing/)
  } finally { ctx.scheduler.stop(); cleanup() }
})
