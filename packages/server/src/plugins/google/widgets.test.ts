import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { DRAFT_MAX, draftCard, drafts, googleWidgets, PREVIEW_MAX, type Draft } from './widgets.js'

const row = (body: string): Draft => ({ id: 'D1', agentId: 'a', to: ['p@y.com'], subject: 'S', body })

test('draft card: a body over the preview says how much is hidden and cannot be sent until expanded', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const long = 'x'.repeat(PREVIEW_MAX + 904)
    drafts(m.ctx).put(row(long))
    const { data } = draftCard(row(long))
    assert.equal(data.body.length, PREVIEW_MAX)
    assert.equal(data.more, 904)
    assert.equal(draftCard(row('short')).data.more, undefined)
    const w = { body: { data }, agentId: 'a' } as never
    const send = googleWidgets['google.draft']!.actions.send!.run!
    await assert.rejects(send(m.ctx, w, {}, (async () => '') as never), (e: { status?: number }) => e.status === 409)
    const r = (await googleWidgets['google.draft']!.actions.expand!.run!(m.ctx, w, {}, (async () => '') as never)) as { data: { body: string; more?: number } }
    assert.equal(r.data.body.length, long.length)
    assert.equal(r.data.more, undefined)
    assert.ok(long.length <= DRAFT_MAX)
    // the expanded card no longer trips the guard (the failure now comes later, not from the preview check)
    await assert.rejects(send(m.ctx, { body: { data: r.data }, agentId: 'a' } as never, {}, (async () => '') as never), (e: { status?: number; message: string }) => !/longer than the preview/.test(e.message))
  } finally { m.cleanup() }
})
