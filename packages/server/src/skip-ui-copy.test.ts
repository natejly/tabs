import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { createApp } from './http.js'
import { ensureToken } from './config.js'
import { SKIP_LINE } from './prompt.js'
import { FakeClaude, makeCtx, text } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'

const flat = (c: { messages: unknown }) => JSON.stringify(c.messages)

test('P15: the Skip line reaches the model on every turn with Skip on', async () => {
  const claude = new FakeClaude([[text('a')], [text('b')], [text('c')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const id = ctx.agents.ensureMain().id
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(id)
    ctx.agents.update(id, { skipPermissions: true })
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm2', text: 'hi again' })
    await ctx.loop.idle(id)
    // a routine-sourced turn with Skip still on
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm3', text: 'tick', initiator: 'routine' })
    await ctx.loop.idle(id)
    assert.ok(!flat(claude.calls[0]).includes(SKIP_LINE), 'Skip off: no line')
    assert.ok(flat(claude.calls[1]).includes(SKIP_LINE), 'Skip on: line')
    const last = JSON.stringify(claude.calls[2].messages.at(-1))
    assert.ok(last.includes(SKIP_LINE), 'routine turn: line (Skip holds there too)')
  } finally { cleanup() }
})

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}

test('P10/S15: PATCH skipPermissions writes an agent_mode_change row naming field and principal kind', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const main = ctx.agents.ensureMain().id
  try {
    const patch = (token: string, body: unknown) => fetch(`${base}/api/agents/${main}`, { method: 'PATCH', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal((await patch('dev-token', { skipPermissions: true })).status, 403) // E22: a device never raises autonomy
    assert.equal((await patch(ensureToken(root), { skipPermissions: true })).status, 200)
    assert.equal((await patch(ensureToken(root), { autoMode: true })).status, 200)
    assert.equal((await patch('dev-token', { planMode: true })).status, 200) // a phone may switch plan mode; the row names who
    assert.equal((await patch('dev-token', { name: 'Renamed' })).status, 200) // not a mode field: no row
    const rows = ctx.audit.list({ agentId: main, kinds: ['agent_mode_change'] })
    const by = (f: string) => rows.find((r) => (r.data as any).field === f)
    assert.equal(rows.length, 3)
    assert.equal((by('skipPermissions')!.data as any).principal, 'owner')
    assert.equal((by('autoMode')!.data as any).principal, 'owner')
    assert.deepEqual([(by('planMode')!.data as any).to, (by('planMode')!.data as any).principal], [true, 'device'])
  } finally { server.close(); cleanup() }
})
