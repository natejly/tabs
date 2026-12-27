import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { portBlock, portEnv, PORT_COUNT, PORT_FIRST } from './portblock.js'
import { sessions, type Rec } from './store.js'

test('each worktree gets its own ten ports; sessions in one folder share them; the project folder gets none', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const rec = (id: string, cwd: string, own = true) => { const s = { id, repoId: 'r1', agentId: 'a1', cwd, ...(own ? { madeWt: cwd } : {}), state: 'idle', live: false, createdAt: 1, files: [] } as unknown as Rec; sessions(ctx).put(s); return s }
    const a = rec('a', '/w/a'), b = rec('b', '/w/b'), side = rec('side', '/w/a', false), main = rec('main', '/repo', false)
    assert.equal(portBlock(ctx, a), PORT_FIRST)
    assert.equal(portBlock(ctx, b), PORT_FIRST + PORT_COUNT)
    assert.equal(portBlock(ctx, side), PORT_FIRST)
    assert.deepEqual(portEnv(ctx, main), {})
    assert.deepEqual(portEnv(ctx, sessions(ctx).get('a')!), { TABS_PORT: String(PORT_FIRST), TABS_PORT_COUNT: '10' })
    for (const id of ['a', 'side']) sessions(ctx).put({ ...sessions(ctx).get(id)!, discardedAt: 2 })
    assert.equal(portBlock(ctx, rec('c', '/w/c')), PORT_FIRST, 'a discarded worktree frees its block')
  } finally { cleanup() }
})
