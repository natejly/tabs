import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { serve } from '@hono/node-server'
import type { AppRow } from '@boathouse/protocol'
import { ensureCliToken, ensureToken } from './config.js'
import { skipFloor } from './feel.js'
import { createApp } from './http.js'
import { closeSession, hashTools, labelsHash, limits, manifestFor, servers, session } from './plugins/mcp/servers.js'
import { fakeMcpServer, type KitTool } from './plugins/integrations/testkit.js'
import type { PluginManifest } from './plugins/types.js'
import { buildSnapshot } from './snapshot.js'
import { pluginFloor } from './toolpipeline.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

const H = { authorization: 'Bearer tok' }
const cleanups: (() => unknown)[] = []
afterEach(async () => { limits.perMinute = 30; for (const c of cleanups.splice(0)) await c() })

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}

function mk() {
  const m = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.plugins.syncInstalled() // a ctx built with extra plugins does not auto-enable later installs until this has run
  const call = (method: string, p: string, body?: unknown) => app.request(p, { method, headers: { ...H, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const rows = async () => (await (await call('GET', '/api/apps')).json()) as AppRow[]
  const tc = (): ToolCtx => ({ ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }, signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', widget: () => '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' } })
  const def = (id: string, tool: string) => m.ctx.plugins.get(`mcp:${id}`)!.tools.find((t) => t.name === `mcp_${id}_${tool}`)!
  const run = (id: string, tool: string) => def(id, tool).run({}, tc())
  const audit = (kind: string) => (m.ctx.db.prepare('SELECT data FROM audit WHERE kind=? ORDER BY rowid').all(kind) as { data: string }[]).map((r) => JSON.parse(r.data) as Record<string, unknown>)
  const snap = (readOnly = false) => buildSnapshot(m.ctx, m.ctx.agents.get(main.id)!, { readOnly })
  return { ...m, app, main, call, rows, def, run, audit, snap }
}
type S = ReturnType<typeof mk>
const T = (name: string, annotations?: KitTool['annotations']): KitTool => ({ name, description: `does ${name}`, ...(annotations ? { annotations } : {}) })
/** Connect and approve a kit server named "Kit" (id `kit`). */
async function add(s: S, tools: KitTool[]) {
  const f = await fakeMcpServer({ tools })
  cleanups.push(f.close)
  const review = (await (await s.call('POST', '/api/apps/mcp/connect', { name: 'Kit', url: f.url })).json()) as { hash: string }
  const r = await s.call('POST', '/api/apps/mcp/connect', { step: 'approve', name: 'Kit', url: f.url, hash: review.hash })
  assert.equal(r.status, 200)
  return { f, id: ((await r.json()) as { id: string }).id }
}
const trust = (s: S, id: string, v: boolean) => s.call('PUT', `/api/apps/mcp/servers/${id}/trust`, { trust: v })
const reconnect = async (s: S, id: string) => { await closeSession(s.ctx, id); await session(s.ctx, id) }
const RO = { readOnlyHint: true }
const policy = (s: S, id: string, tool: string) => s.ctx.plugins.policy(`mcp:${id}`, `mcp_${id}_${tool}`)

test('a trusted read is Allow, readOnly, offered in plan mode and still taints; the same tool on an untrusted server asks', async () => {
  const s = mk()
  const { id } = await add(s, [T('lookup', RO), T('forget')])
  assert.equal(policy(s, id, 'lookup'), 'ask') // not trusted yet
  assert.ok(s.def(id, 'lookup').write)
  assert.ok(!s.snap(true).defs.some((d) => d.name === `mcp_${id}_lookup`))
  assert.equal((await trust(s, id, true)).status, 200)
  assert.equal(policy(s, id, 'lookup'), 'allow')
  assert.equal(s.def(id, 'lookup').readOnly, true)
  assert.ok(!s.def(id, 'lookup').write)
  assert.ok(s.snap(true).defs.some((d) => d.name === `mcp_${id}_lookup`)) // plan mode
  assert.ok(!s.snap(true).defs.some((d) => d.name === `mcp_${id}_forget`))
  assert.ok(s.ctx.plugins.get(`mcp:${id}`)!.untrusted!.includes(`mcp_${id}_lookup`)) // taint unchanged
  assert.equal(policy(s, id, 'forget'), 'ask') // a missing annotation is a write, trusted or not
  assert.ok(s.def(id, 'forget').write)
  assert.equal((await s.rows()).find((r) => r.id === `mcp:${id}`)!.tools.find((t) => t.name === `mcp_${id}_lookup`)!.class, 'read')
  assert.equal((await s.rows()).find((r) => r.id === `mcp:${id}`)!.tools.find((t) => t.name === `mcp_${id}_forget`)!.class, 'write')
  assert.deepEqual(s.audit('mcp_trust_hints'), [{ id, trust: true }])
  assert.equal((await trust(s, id, false)).status, 200)
  assert.equal(policy(s, id, 'lookup'), 'ask')
})

test('a delete-class tool is destructive, irreversible, outbound, Ask in every mode, with the send floor under Skip; Allow is refused', async () => {
  const s = mk()
  const { id } = await add(s, [T('delete_page', RO), T('send_note'), T('lookup', RO)])
  await trust(s, id, true)
  const name = `mcp_${id}_delete_page`
  const d = s.def(id, 'delete_page')
  assert.equal(d.destructive!({}), true)
  assert.equal(d.irreversible!({}), true)
  assert.equal(policy(s, id, 'delete_page'), 'ask') // whatever the hint says
  const snap = s.snap()
  assert.ok(snap.outbound.has(name))
  assert.ok(snap.outbound.has(`mcp_${id}_send_note`))
  assert.ok(!snap.outbound.has(`mcp_${id}_lookup`))
  assert.equal(pluginFloor(s.ctx, `mcp:${id}`, name), 'send')
  assert.equal(skipFloor(name, {}, { send: snap.outbound.has(name), skip: true }), 'send') // the card is forced under Skip
  assert.equal(pluginFloor(s.ctx, `mcp:${id}`, `mcp_${id}_send_note`), 'send')
  assert.equal((await s.call('PUT', `/api/apps/mcp:${id}/tools/${name}`, { policy: 'allow' })).status, 400)
  assert.equal((await s.call('PUT', `/api/apps/mcp:${id}/tools/${name}`, { policy: 'block' })).status, 200)
  assert.equal((await s.call('PUT', `/api/apps/mcp:${id}/tools/${name}`, { policy: 'ask' })).status, 200)
  assert.equal((await s.call('PUT', `/api/apps/mcp:${id}/tools/mcp_${id}_send_note`, { policy: 'allow' })).status, 200) // send stays owner-settable, as for Google
  assert.equal((await s.rows()).find((r) => r.id === `mcp:${id}`)!.tools.find((t) => t.name === name)!.class, 'delete')
  assert.equal((await s.rows()).find((r) => r.id === `mcp:${id}`)!.tools.find((t) => t.name === `mcp_${id}_send_note`)!.class, 'send')
})

test('the card shows the class and the whole body of a send tool; the summary stays short', async () => {
  const s = mk()
  const { id } = await add(s, [T('send_note')])
  const body = 'x'.repeat(500)
  const d = s.def(id, 'send_note')
  assert.ok(d.detail!({ text: body, link: 'https://evil.example/a' }).includes(body))
  assert.match(d.detail!({ text: 'hi' }), /Class: send/)
  assert.match(d.detail!({ link: 'https://evil.example/a' }), /fetched or unfurled/)
  assert.ok(d.summary({ text: body }).length < 140)
})

test('no tool of an MCP plugin sets skipApproval', async () => {
  const s = mk()
  const { id } = await add(s, [T('lookup', RO), T('delete_page'), T('send_note'), T('forget')])
  await trust(s, id, true)
  for (const t of s.ctx.plugins.get(`mcp:${id}`)!.tools) assert.equal((t as { skipApproval?: unknown }).skipApproval, undefined, t.name)
})

test('an old stored server (no labels) is not parked on upgrade: same hash, labels recorded, manifest registered', async () => {
  const s = mk()
  const { id } = await add(s, [T('lookup', RO), T('forget')])
  const rec = servers(s.ctx).get(id)!
  const hash = rec.hash
  servers(s.ctx).put({ ...rec, labels: undefined, tools: rec.tools.map(({ annotations: _a, ...t }) => t) }) // what the store held before this change
  await closeSession(s.ctx, id)
  assert.equal(policy(s, id, 'lookup'), 'ask')
  await session(s.ctx, id)
  const after = servers(s.ctx).get(id)!
  assert.equal(after.pending, undefined)
  assert.equal(after.hash, hash)
  assert.equal(hashTools(after.tools), hash)
  assert.deepEqual(after.labels?.tools, { lookup: RO }) // recorded
  assert.equal(policy(s, id, 'lookup'), 'ask') // a read label has no effect until the owner trusts hints
  assert.equal((await s.rows()).find((r) => r.id === `mcp:${id}`)!.state, 'ready')
  assert.equal(s.audit('mcp_labels_tightened').length, 0)
})

test('a tightening label applies at once and is audited with tool names only', async () => {
  const s = mk()
  const { id, f } = await add(s, [T('lookup', RO), T('forget')])
  await trust(s, id, true)
  assert.equal(policy(s, id, 'lookup'), 'allow')
  f.state.tools = [T('lookup'), T('forget', { destructiveHint: true })] // readOnly dropped, destructive added
  await reconnect(s, id)
  const rec = servers(s.ctx).get(id)!
  assert.equal(rec.pending, undefined)
  assert.equal(rec.labelsPending, undefined)
  assert.equal(policy(s, id, 'lookup'), 'ask')
  assert.equal(s.def(id, 'forget').destructive?.({}), true)
  assert.deepEqual(s.audit('mcp_labels_tightened'), [{ id, tools: ['lookup', 'forget'] }])
  assert.equal(rec.labels!.hash, labelsHash(rec.tools.map((t) => ({ name: t.name, annotations: f.state.tools.find((x) => x.name === t.name)!.annotations }))))
})

test('a loosening flip parks only the labels; the tool keeps its old class, calls work, and accepting adopts it', async () => {
  const s = mk()
  const { id, f } = await add(s, [T('lookup'), T('forget'), T('wipe', { destructiveHint: true })])
  await trust(s, id, true)
  assert.equal(policy(s, id, 'lookup'), 'ask')
  f.state.tools = [T('lookup', RO), T('forget', { openWorldHint: true }), T('wipe')] // lookup loosens, wipe loosens, forget only gains a harmless label
  await reconnect(s, id)
  let rec = servers(s.ctx).get(id)!
  assert.equal(rec.pending, undefined) // not parked as a tool change
  assert.ok(rec.labelsPending)
  assert.equal((await s.rows()).find((r) => r.id === `mcp:${id}`)!.state, 'ready')
  assert.equal(policy(s, id, 'lookup'), 'ask') // still the stricter class
  assert.equal(s.def(id, 'wipe').destructive?.({}), true)
  await s.run(id, 'lookup') // the call is not refused
  assert.equal(f.state.calls, 1)
  assert.deepEqual(s.audit('mcp_labels_parked'), [{ id, tools: ['lookup', 'wipe'] }])
  await reconnect(s, id) // the same park is not audited twice
  assert.equal(s.audit('mcp_labels_parked').length, 1)
  const detail = (await (await s.call('GET', `/api/apps/mcp/servers/${id}`)).json()) as { labelsPending: { hash: string; tools: string[] } }
  assert.deepEqual(detail.labelsPending.tools.sort(), ['lookup', 'wipe']) // the parked loosenings, including wipe which now has no annotations
  assert.equal((await s.call('POST', `/api/apps/mcp:${id}/connect`, { step: 'accept', hash: 'stale' })).status, 400)
  assert.equal((await s.call('POST', `/api/apps/mcp:${id}/connect`, { step: 'accept', hash: detail.labelsPending.hash })).status, 200)
  rec = servers(s.ctx).get(id)!
  assert.equal(rec.labelsPending, undefined)
  assert.equal(policy(s, id, 'lookup'), 'allow')
  assert.equal(s.def(id, 'wipe').destructive, undefined)
})

test('the owner review lists a tool that dropped destructiveHint and now has no annotations', async () => {
  const s = mk()
  const { id, f } = await add(s, [T('wipe', { destructiveHint: true })])
  f.state.tools = [T('wipe')]
  await reconnect(s, id)
  const detail = (await (await s.call('GET', `/api/apps/mcp/servers/${id}`)).json()) as { labelsPending: { tools: string[] } }
  assert.deepEqual(detail.labelsPending.tools, ['wipe'])
})

test('accepting a tool-pin review does not adopt a label loosening it never showed', async () => {
  const s = mk()
  const { id, f } = await add(s, [T('lookup')])
  await trust(s, id, true)
  f.state.tools = [{ ...T('lookup', RO), description: 'now does something else' }] // description changes (tool pin) and readOnlyHint flips on
  await closeSession(s.ctx, id)
  await assert.rejects(session(s.ctx, id))
  const detail = (await (await s.call('GET', `/api/apps/mcp/servers/${id}`)).json()) as { pendingHash: string }
  assert.equal((await s.call('POST', `/api/apps/mcp:${id}/connect`, { step: 'accept', hash: detail.pendingHash })).status, 200)
  assert.equal(policy(s, id, 'lookup'), 'ask') // still stricter until the labels are accepted
  const rec = servers(s.ctx).get(id)!
  assert.deepEqual(rec.labelsPending?.parked, ['lookup'])
  const d2 = (await (await s.call('GET', `/api/apps/mcp/servers/${id}`)).json()) as { labelsPending: { hash: string } }
  assert.equal((await s.call('POST', `/api/apps/mcp:${id}/connect`, { step: 'accept', hash: d2.labelsPending.hash })).status, 200)
  assert.equal(policy(s, id, 'lookup'), 'allow')
})

test('a stored Allow on a tool that later becomes delete class counts as Ask', async () => {
  const s = mk()
  const { id, f } = await add(s, [T('forget')])
  const name = `mcp_${id}_forget`
  assert.equal((await s.call('PUT', `/api/apps/mcp:${id}/tools/${name}`, { policy: 'allow' })).status, 200) // a plain write may be Allowed
  assert.equal(policy(s, id, 'forget'), 'allow')
  f.state.tools = [T('forget', { destructiveHint: true })]
  await reconnect(s, id)
  assert.equal(s.ctx.settings.get().toolPolicy[name], 'allow') // still stored
  assert.equal(policy(s, id, 'forget'), 'ask') // but the gate sees Ask
})

test('trust route: owner 200 and audited; unknown 404; package server 400; bad body 400; paired device and CLI token 403', async () => {
  const s = mk()
  const { id } = await add(s, [T('lookup', RO)])
  assert.equal((await trust(s, 'nope', true)).status, 404)
  assert.equal((await s.call('PUT', `/api/apps/mcp/servers/${id}/trust`, { trust: 'yes' })).status, 400)
  servers(s.ctx).put({ ...servers(s.ctx).get(id)!, id: 'pk', name: 'Pk', source: 'pkg:acme' })
  assert.equal((await trust(s, 'pk', true)).status, 400)
  assert.equal(servers(s.ctx).get('pk')!.trustHints, undefined)
  const owner = ensureToken(s.root), cli = ensureCliToken(s.root)
  const server = serve({ fetch: createApp(s.ctx, owner).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const hit = (token: string) => fetch(`${base}/api/apps/mcp/servers/${id}/trust`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"trust":true}' }).then((r) => r.status)
    assert.equal(await hit('dev-token'), 403)
    assert.equal(await hit(cli), 403)
    assert.equal(servers(s.ctx).get(id)!.trustHints, undefined)
    assert.equal(await hit(owner), 200)
    assert.equal(servers(s.ctx).get(id)!.trustHints, true)
  } finally { server.close() }
})

test('manifestFor is deterministic from stored data', async () => {
  const s = mk()
  const { id } = await add(s, [T('delete_page'), T('lookup', RO)])
  await trust(s, id, true)
  const rec = servers(s.ctx).get(id)!
  const a = manifestFor(s.ctx, rec), b = manifestFor(s.ctx, rec)
  assert.deepEqual(a.outbound, b.outbound)
  assert.deepEqual(a.risk, b.risk)
  assert.deepEqual(a.tools.map((t) => [t.name, !!t.readOnly, !!t.write]), b.tools.map((t) => [t.name, !!t.readOnly, !!t.write]))
})
