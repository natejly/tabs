import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BUILTIN } from './plugins/builtin.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('tool names are unique across BUILTIN', () => {
  const names = BUILTIN.flatMap((m) => m.tools.map((t) => t.name))
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [])
})

test('contextIndex + ctxtree together offer no duplicate tool names', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ loop: { ctxtree: true }, context: { contextIndex: true } } as any, 'owner')
    const s = buildSnapshot(ctx, ctx.agents.get(a.id)!, { provider: 'anthropic' } as any)
    const names = s.params.map((p: any) => p.name)
    assert.deepEqual(names.filter((n: string, i: number) => names.indexOf(n) !== i), [])
    assert.ok(names.includes('ctx_search') && names.includes('ctxtree_search'))
  } finally { cleanup() }
})
