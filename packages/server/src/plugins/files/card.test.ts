import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolCtx } from '../../tools/types.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { MAX_ADOPT } from '../python/tools.js'
import { postDelivered } from './deliver.js'
import type { DeliveredData } from './widgets.js'

test('the card lists every file one run may add: the Bot is told they are all on it', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const rows = Array.from({ length: MAX_ADOPT }, (_, i) => ({ id: `f${i}`, name: `chart-${i}.png`, size: 9, kind: 'image', version: 1 }))
    postDelivered({ ctx, t: { agent: a, tAgentId: a.id, tSessionId: a.currentSessionId }, turn: { quiet: false }, toolUseId: 't1' } as unknown as ToolCtx, rows)
    const cards = ctx.tx.page(a.id, undefined, 50, a.currentSessionId).flatMap((e) => (e.body.kind === 'widget' ? [e.body.data as DeliveredData] : []))
    assert.equal(cards.length, 1)
    assert.deepEqual(cards[0]!.files.map((f) => f.id), rows.map((r) => r.id))
  } finally { cleanup() }
})
