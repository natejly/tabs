// A tool that calls other tools (`ToolCtx.callTool`) learns how each call ended, and can give one up without ending the turn.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginManifest } from './plugins/types.js'
import type { ToolCtx, ToolDef } from './tools/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

type Called = Awaited<ReturnType<NonNullable<ToolCtx['callTool']>>>

/** A turn whose one tool call runs `body`, with a tool `zz_act` beside it that always asks the owner. */
async function rig(body: (c: ToolCtx) => Promise<unknown>) {
  const acted: unknown[] = []
  const inner: ToolDef = { name: 'zz_act', description: 'acts', properties: {}, required: [], summary: () => 'zz', surface: 'computer', destructive: () => true, async run(i) { acted.push(i); return 'acted' } }
  const plain: ToolDef = { name: 'zz_plain', description: 'reads', properties: {}, required: [], summary: () => 'zz', async run() { return 'read' } }
  const outer: ToolDef = { name: 'zz_outer', description: 'calls', properties: {}, required: [], summary: () => 'zz', callsTools: true, async run(_i, c) { await body(c); return 'outer done' } }
  const plugin: PluginManifest = { id: 'zzcall', name: 'ZZ', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false, tools: [inner, plain, outer] }
  const claude = new FakeClaude([[toolUse('t1', 'zz_outer', {})], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', plugin.id] })
  void m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  return { ...m, claude, acted, idle: () => m.ctx.loop.idle(main.id) }
}

test('callTool says how the call ended: done, or denied by the owner', async () => {
  const got: Called[] = []
  const s = await rig(async (c) => { got.push(await c.callTool!('zz_plain', {}), await c.callTool!('zz_act', {})) })
  try {
    await waitFor(() => s.ctx.approvals.pending().length === 1)
    s.ctx.approvals.resolve(s.ctx.approvals.pending()[0]!.approvalId, 'deny')
    await s.idle()
    assert.deepEqual(got.map((r) => [r.status, r.isError]), [['done', false], ['denied', true]])
    assert.deepEqual(s.acted, [])
  } finally { s.cleanup() }
})

test('callTool with a signal: aborting it closes that call\'s waiting card, and the turn goes on', async () => {
  const ac = new AbortController()
  const got: Called[] = []
  const s = await rig(async (c) => { got.push(await c.callTool!('zz_act', {}, { signal: ac.signal }), await c.callTool!('zz_plain', {})) })
  try {
    await waitFor(() => s.ctx.approvals.pending().length === 1)
    const id = s.ctx.approvals.pending()[0]!.approvalId
    ac.abort()
    await s.idle()
    assert.deepEqual(s.ctx.approvals.pending(), [])
    try { s.ctx.approvals.resolve(id, 'allow-once') } catch { /* already closed */ }
    assert.deepEqual(got.map((r) => [r.status, r.isError]), [['cancelled', true], ['done', false]])
    assert.deepEqual(s.acted, []) // a late yes runs nothing
    assert.equal(s.claude.calls.length, 2) // the Bot got its result and answered
  } finally { s.cleanup() }
})
