import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { MAIN_VOICE } from './index.js'

test('the main Bot texts in its own voice; other Bots and side threads do not', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const other = ctx.agents.create({ name: 'Researcher' })
    const has = async (a: typeof main, thread?: string) => (await buildSystem(ctx, a, buildSnapshot(ctx, a, {}), thread)).some((b) => b.text === MAIN_VOICE)
    assert.equal(await has(main), true)
    assert.equal(await has(other), false)
    assert.equal(await has(main, 'crew:1'), false)
  } finally { cleanup() }
})
