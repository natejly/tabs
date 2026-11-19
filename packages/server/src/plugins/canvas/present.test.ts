import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { canvases, canvasTools } from './tools.js'

const tool = (n: string) => canvasTools.find((t) => t.name === n)!

test('canvas presentations: create, edit diff, unknown id, bad op', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const cv = canvases(ctx).put({ id: 'c1', agentId: agent.id, title: 'Chart', version: 1, html: '<p>a</p>\n<p>b</p>', createdAt: 1, updatedAt: 1 })
    const o = { agent }
    const c = await tool('canvas_create').present!(ctx, { title: 'New', tsx: 'export default () => null' }, o)
    assert.equal(c.title, 'Create canvas New?')
    assert.equal(c.fields!.find((f) => f.label === 'Change')!.value, '+export default () => null')
    const e = await tool('canvas_edit').present!(ctx, { id: cv.id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>b</p>', new: '<p>c</p>' }, { op: 'set_title', title: 'Chart 2' }] }, o)
    assert.equal(e.title, 'Edit canvas Chart?')
    assert.equal(e.fields!.find((f) => f.label === 'Change')!.value, '-<p>b</p>\n+<p>c</p>')
    assert.equal(e.fields!.find((f) => f.label === 'New title')!.value, 'Chart 2')
    const none = await tool('canvas_edit').present!(ctx, { id: 'ghost', baseVersion: 1, ops: [] }, o)
    assert.equal(none.title, "Details unavailable for 1 canvas?")
    assert.match(none.fields![0]!.value, /ghost/)
    const bad = await tool('canvas_edit').present!(ctx, { id: 'c1', baseVersion: 1, ops: [{ op: 'str_replace', old: 'zzz', new: 'q' }] }, o)
    assert.equal(bad.title, "Details unavailable for 1 canvas?")
    assert.ok(bad.fields![0]!.value.startsWith('c1'))
  } finally { m.cleanup() }
})

test('canvas_edit with no ops is a clear no-op: unchanged version, points at canvas_read', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const cv = canvases(ctx).put({ id: 'c2', agentId: agent.id, title: 'T', version: 3, html: '<p>a</p>', createdAt: 1, updatedAt: 1 })
    const out = await tool('canvas_edit').run({ id: cv.id, baseVersion: 3, ops: [] }, { ctx, t: { agent, tAgentId: agent.id, tSessionId: 's' }, turn: { sources: new Set() } } as never)
    assert.match(String(out), /No ops given: canvas c2 is unchanged \(version 3\).*canvas_read/)
    assert.equal(canvases(ctx).get('c2')!.version, 3)
    const pr = await tool('canvas_edit').present!(ctx, { id: cv.id, baseVersion: 3, ops: [] }, { agent })
    assert.match(pr.fields![0]!.value, /no ops/)
  } finally { m.cleanup() }
})
