import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { compressBacklog, mem, OWNER } from './optmem.js'

test('a compression that finds nothing to do does not block the next one for that scope', async () => {
  const claude = new FakeClaude([], () => ({ text: 'summary of both lines' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    mem(ctx).append(OWNER, 'first shared note')
    await compressBacklog(ctx, OWNER) // nothing pending yet: the run ends before its first await
    mem(ctx).append(OWNER, 'second shared note')
    assert.ok(mem(ctx).pending(OWNER).length > 0, 'a block is now due')
    await compressBacklog(ctx, OWNER)
    assert.equal(claude.reviews.length, 1)
    assert.equal(mem(ctx).node(OWNER, 0, 2), 'summary of both lines')
  } finally { cleanup() }
})

test('two overlapping compressions of one scope share a single run', async () => {
  const claude = new FakeClaude([], () => ({ text: 'one line' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    mem(ctx).append(OWNER, 'a note')
    mem(ctx).append(OWNER, 'another note')
    const a = compressBacklog(ctx, OWNER)
    const b = compressBacklog(ctx, OWNER)
    assert.equal(a, b)
    await a
    assert.equal(claude.reviews.length, 1)
    await compressBacklog(ctx, OWNER) // the entry is cleared after the run: a later call starts fresh and finds nothing due
    assert.equal(claude.reviews.length, 1)
  } finally { cleanup() }
})
