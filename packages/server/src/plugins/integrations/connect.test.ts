import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { kvSet } from '../../db.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { forget, freeId, manifestFor, netGuard, reserved, servers, type McpServer } from '../mcp/servers.js'
import { hasMcp } from '../recommended/resolve.js'
import { adopt, migrateWith, placeholder, reregister, withClasses } from './index.js'
import type { Entry } from './schema.js'
import { fakeMcpServer } from './testkit.js'

const cleanups: (() => unknown)[] = []
afterEach(async () => { netGuard.publicOnly = true; for (const c of cleanups.splice(0)) await c() })

const H = { authorization: 'Bearer tok' }
const entry = (id: string, url: string, extra: Partial<Entry> = {}): Entry => ({
  id, name: `Kit ${id}`, description: 'A kit service', category: 'dev', icon: 'plug', homepage: 'https://example.com', status: 'unverified',
  server: { url }, auth: { kind: 'none' }, tools: { trustReadOnlyHints: false }, ...extra,
}) as Entry

function mk() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  const post = (p: string, body?: unknown) => app.request(p, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const rows = async () => (await (await app.request('/api/apps', { headers: H })).json()) as AppRow[]
  return { ...m, app, main, post, rows }
}
const kit = async (auth?: string) => {
  const k = await fakeMcpServer({ tools: [{ name: 'search', description: 'find things', annotations: { readOnlyHint: true } }], ...(auth ? { auth } : {}) })
  cleanups.push(k.close)
  return k
}
const stored = (id: string, url: string, extra: Partial<McpServer> = {}): McpServer => ({ id, name: id, url, hash: 'h', tools: [], ...extra }) as McpServer

test('connect through the catalog: review, approve, record tagged, hash pinned, audit lines written', async () => {
  netGuard.publicOnly = false
  const k = await kit()
  const s = mk()
  migrateWith(s.ctx, [entry('kit1', k.url)])
  const r = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'review', url: 'https://evil.example/mcp', name: 'Evil' })).json()) as { step: string; tools: { name: string }[]; hash: string; name: string }
  assert.equal(r.step, 'review')
  assert.equal(r.name, 'Kit kit1') // the entry's name, not the request's
  assert.deepEqual(r.tools.map((t) => t.name), ['search'])
  assert.equal(servers(s.ctx).list().length, 0)
  const done = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'approve', hash: r.hash, url: 'https://evil.example/mcp' })).json()) as { step: string; id: string }
  assert.deepEqual(done, { step: 'done', id: 'kit1' })
  const rec = servers(s.ctx).get('kit1')!
  assert.deepEqual(rec.integration, { id: 'kit1', v: 1 })
  assert.equal(rec.url, k.url)
  assert.equal(rec.hash, r.hash)
  assert.ok(s.ctx.audit.list({ limit: 50 }).some((e) => e.kind === 'mcp_added'))
})

test('a wrong hash at approve is refused and stores nothing', async () => {
  netGuard.publicOnly = false
  const k = await kit()
  const s = mk()
  migrateWith(s.ctx, [entry('kit1', k.url)])
  const r = await s.post('/api/apps/mcp:kit1/connect', { step: 'approve', hash: 'nope' })
  assert.equal(r.status, 400)
  assert.equal(servers(s.ctx).list().length, 0)
})

test('the generic dialog is unchanged: a plain URL stores a record with no integration', async () => {
  const k = await kit()
  const s = mk()
  const review = (await (await s.post('/api/apps/mcp/connect', { name: 'Plain One', url: k.url })).json()) as { hash: string }
  const r = (await (await s.post('/api/apps/mcp/connect', { step: 'approve', name: 'Plain One', url: k.url, hash: review.hash })).json()) as { id: string }
  assert.equal(r.id, 'plain-one')
  const rec = servers(s.ctx).get('plain-one')!
  assert.equal(rec.integration, undefined)
  assert.equal(rec.name, 'Plain One')
  assert.equal(s.ctx.plugins.get('mcp:plain-one')!.integration, undefined)
})

test('a catalog entry connects only to its own address: variants, unknown variant, private host', async () => {
  const k = await kit()
  const s = mk()
  const e = entry('kit1', k.url, { server: { url: k.url, variants: [{ id: 'ro', name: 'Read only', url: `${k.url}/ro` }] } })
  migrateWith(s.ctx, [e])
  netGuard.publicOnly = false
  const bad = await s.post('/api/apps/mcp:kit1/connect', { step: 'review', variant: 'nope' })
  assert.equal(bad.status, 400)
  // The public-host rule: a loopback address is refused for a catalog connection.
  netGuard.publicOnly = true
  const refused = await s.post('/api/apps/mcp:kit1/connect', { step: 'review' })
  assert.equal(refused.status, 400)
  assert.match(await refused.text(), /private or local/)
  assert.equal(k.state.hits.length, 0) // never contacted
})

test('a variant URL is used and recorded', async () => {
  netGuard.publicOnly = false
  const k = await kit()
  const s = mk()
  const e = entry('kit1', k.url, { server: { url: `${k.url}x`, variants: [{ id: 'main', name: 'Main', url: k.url }] } })
  migrateWith(s.ctx, [e])
  const r = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'review', variant: 'main' })).json()) as { hash: string }
  await s.post('/api/apps/mcp:kit1/connect', { step: 'approve', variant: 'main', hash: r.hash })
  assert.deepEqual(servers(s.ctx).get('kit1')!.integration, { id: 'kit1', variant: 'main', v: 1 })
})

test('a stored catalog connection gets the package rule on later sessions: public host checked', async () => {
  const k = await kit()
  const s = mk()
  servers(s.ctx).put(stored('kit1', k.url, { integration: { id: 'kit1', v: 1 } }))
  const { session } = await import('../mcp/servers.js')
  netGuard.publicOnly = true
  await assert.rejects(session(s.ctx, 'kit1'), /private or local/)
  assert.equal(k.state.hits.length, 0)
  const plain = mk()
  servers(plain.ctx).put(stored('plain', k.url))
  await session(plain.ctx, 'plain').catch(() => {}) // a custom server is not held to it (it may fail for its own reasons)
  assert.ok(k.state.hits.length > 0)
})

test('placeholder: one per connectable entry, none for needs stubs, needs_connection, suggestable, open target, AppRow.integration', async () => {
  const s = mk()
  const stub = { ...entry('slacky', 'https://mcp.example.com/mcp'), needs: 'vendor-app', blocker: 'Needs your own app' } as Entry
  const nos = { ...entry('nosrv', 'https://x.example.com/mcp'), server: undefined, needs: 'preview', blocker: 'soon' } as Entry
  migrateWith(s.ctx, [entry('kit1', 'https://mcp.example.com/mcp'), stub, nos])
  assert.ok(s.ctx.plugins.get('mcp:kit1'))
  assert.equal(s.ctx.plugins.get('mcp:slacky'), undefined)
  assert.equal(s.ctx.plugins.get('mcp:nosrv'), undefined)
  const row = (await s.rows()).find((r) => r.id === 'mcp:kit1')!
  assert.equal(row.state, 'needs_connection')
  assert.equal(row.integration, 'kit1')
  assert.deepEqual(row.connect, { kind: 'open', target: 'settings:integrations/kit1' })
  assert.ok(s.ctx.plugins.notEnabled(s.main).some((n) => n.includes('(mcp:kit1)')))
  assert.equal(s.ctx.plugins.idsFor(s.main).includes('mcp:kit1'), false)
})

test('connecting replaces the placeholder under the same id; the stored Bot gets nothing; a new Bot gets it', async () => {
  netGuard.publicOnly = false
  const k = await kit()
  const s = mk()
  migrateWith(s.ctx, [entry('kit1', k.url)])
  const r = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'review' })).json()) as { hash: string }
  await s.post('/api/apps/mcp:kit1/connect', { step: 'approve', hash: r.hash })
  const rows = (await s.rows()).filter((x) => x.id === 'mcp:kit1')
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.state, 'ready')
  assert.equal(rows[0]!.integration, 'kit1')
  assert.equal(s.ctx.plugins.idsFor(s.main).includes('mcp:kit1'), false)
  assert.equal(s.ctx.agents.ensureMain().plugins?.includes('mcp:kit1') ?? false, false)
  assert.equal(s.ctx.plugins.defaultIds().includes('mcp:kit1'), true)
  assert.equal(s.ctx.plugins.get('mcp:kit1')!.autoEnable, false)
  assert.equal(JSON.stringify(rows).includes('?'), false)
})

test('a connection is a default for new Bots until its New Bots setting says no (after re-register)', async () => {
  netGuard.publicOnly = false
  const k = await kit()
  const s = mk()
  servers(s.ctx).put(stored('kit1', k.url, { integration: { id: 'kit1', v: 1 } }))
  s.ctx.plugins.register(manifestFor(s.ctx, servers(s.ctx).get('kit1')!))
  assert.equal(s.ctx.plugins.defaultIds().includes('mcp:kit1'), true)
  for (const on of [false, true]) {
    kvSet(s.ctx.db, 'settings', JSON.stringify({ ...s.ctx.settings.get(), plugins: { integrations: { 'newBots.kit1': on } } })) // INT-6 adds the Select and its write path; 3b only reads the key
    reregister(s.ctx, 'kit1')
    assert.equal(s.ctx.plugins.defaultIds().includes('mcp:kit1'), on)
    s.ctx.plugins.defaultRule = undefined // the product rule agrees with the suite's
    assert.equal(s.ctx.plugins.defaultIds().includes('mcp:kit1'), on)
  }
})

test('disconnect (forget) restores the placeholder and the Bot toggle goes with the record', async () => {
  netGuard.publicOnly = false
  const k = await kit()
  const s = mk()
  const e = entry('kit1', k.url)
  migrateWith(s.ctx, [e])
  const r = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'review' })).json()) as { hash: string }
  await s.post('/api/apps/mcp:kit1/connect', { step: 'approve', hash: r.hash })
  assert.equal(s.ctx.plugins.get('mcp:kit1')!.tools.length, 1)
  await forget(s.ctx, 'kit1')
  assert.equal(servers(s.ctx).get('kit1'), undefined)
  const back = s.ctx.plugins.get('mcp:kit1')!
  assert.equal(back.tools.length, 0)
  assert.equal(back.integration, 'kit1')
  assert.equal(back.status!(s.ctx).state, 'needs_connection')
})

test('adoption: a hand-added server at a catalog URL is tagged and keeps everything; boot twice is stable', async () => {
  const s = mk()
  const e = entry('lin', 'https://mcp.example.com/mcp', { server: { url: 'https://mcp.example.com/mcp', variants: [{ id: 'ro', name: 'Read only', url: 'https://mcp.example.com/mcp/readonly' }] } })
  servers(s.ctx).put(stored('linear-mine', 'https://MCP.example.com/mcp/readonly/', { token: 'sealed', labels: { hash: 'lh', tools: {} } as never, trustHints: true }))
  s.ctx.plugins.register(manifestFor(s.ctx, servers(s.ctx).get('linear-mine')!))
  s.ctx.agents.update(s.main.id, { plugins: [...(s.main.plugins ?? []), 'mcp:linear-mine'] })
  migrateWith(s.ctx, [e])
  const rec = servers(s.ctx).get('linear-mine')!
  assert.deepEqual(rec.integration, { id: 'lin', variant: 'ro', v: 1 })
  assert.equal(rec.token, 'sealed')
  assert.equal(rec.trustHints, true)
  assert.equal(rec.id, 'linear-mine')
  assert.ok(s.ctx.agents.ensureMain().plugins?.includes('mcp:linear-mine'))
  assert.equal(s.ctx.plugins.get('mcp:lin'), undefined) // no second card
  assert.equal(s.ctx.plugins.get('mcp:linear-mine')!.integration, 'lin')
  const before = JSON.stringify(servers(s.ctx).list())
  assert.deepEqual(adopt(s.ctx, [e]), []) // second boot: nothing to do
  migrateWith(s.ctx, [e])
  assert.equal(JSON.stringify(servers(s.ctx).list()), before)
})

test('adoption: a different URL is not adopted and no card covers a stored id', async () => {
  const s = mk()
  const e = entry('lin', 'https://mcp.example.com/mcp')
  servers(s.ctx).put(stored('lin', 'https://elsewhere.example.org/mcp'))
  s.ctx.plugins.register(manifestFor(s.ctx, servers(s.ctx).get('lin')!))
  migrateWith(s.ctx, [e])
  assert.equal(servers(s.ctx).get('lin')!.integration, undefined)
  assert.equal(s.ctx.plugins.get('mcp:lin')!.tools.length, 0) // the stored manifest, still the real one
  assert.equal(s.ctx.plugins.get('mcp:lin')!.integration, undefined)
  assert.equal(s.ctx.plugins.get('mcp:lin')!.connectVia?.(s.ctx)?.kind === 'open', false)
})

test('freeId: the generic dialog never gets a catalog id', async () => {
  const s = mk()
  migrateWith(s.ctx, [entry('kit1', 'https://mcp.example.com/mcp')])
  assert.ok(reserved(s.ctx).has('kit1'))
  assert.equal(freeId(s.ctx, 'Kit1', reserved(s.ctx)), 'kit1-2')
  assert.equal(freeId(s.ctx, 'Other', reserved(s.ctx)), 'other')
  assert.ok(reserved(s.ctx).has('linear')) // the shipped catalog is reserved even before a boot
})

test('hasMcp still matches a stored server without integration by URL', async () => {
  const s = mk()
  servers(s.ctx).put(stored('mine', 'https://mcp.example.com/mcp'))
  const rec = { id: 'mcp-other', name: 'Other', how: { kind: 'mcp', url: 'https://MCP.example.com/mcp/' } } as never
  assert.equal(hasMcp(servers(s.ctx).list(), rec), true)
})

test('placeholder connect for an already-connected id is refused', async () => {
  const s = mk()
  const e = entry('kit1', 'https://mcp.example.com/mcp')
  servers(s.ctx).put(stored('kit1', 'https://elsewhere.example.org/mcp'))
  await assert.rejects(placeholder(s.ctx, e).connect!(s.ctx, { step: 'review' }), /already connected/)
})

test('the catalog review step gives every tool a class and lists the scopes; a hand-added server review has neither', async () => {
  netGuard.publicOnly = false
  const k = await fakeMcpServer({ tools: [{ name: 'search', description: 'find' }, { name: 'post_message', description: 'say' }, { name: 'remove_page', description: 'gone' }, { name: 'update_page', description: 'edit' }] })
  cleanups.push(k.close)
  const s = mk()
  migrateWith(s.ctx, [entry('kit1', k.url, { tools: { reads: ['search'], risky: { remove_page: 'delete' }, trustReadOnlyHints: false } })])
  const r = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'review' })).json()) as { step: string; tools: { name: string; class: string }[]; scopes?: string[] }
  assert.equal(r.step, 'review')
  assert.deepEqual(Object.fromEntries(r.tools.map((t) => [t.name, t.class])), { search: 'read', post_message: 'send', remove_page: 'delete', update_page: 'write' })
  assert.equal(r.scopes, undefined) // a no-sign-in entry asks for no scopes
  const plain = (await (await s.post('/api/apps/mcp/connect', { name: 'Mine', url: k.url, step: 'review' })).json()) as { tools?: { class?: string }[]; scopes?: unknown }
  assert.ok(plain.tools?.length)
  assert.ok(plain.tools!.every((t) => t.class === undefined))
  assert.equal(plain.scopes, undefined)
})

test('withClasses adds the entry scopes for a sign-in entry and leaves a non-review result alone', () => {
  const e = entry('kit2', 'https://mcp.example.com/mcp', { auth: { kind: 'oauth', client: 'dcr', scopes: ['read', 'write'] } as never })
  const r = withClasses(e, { step: 'review', tools: [{ name: 'get_x', description: 'd' }], hash: 'h' }) as { scopes: string[]; tools: { class: string }[] }
  assert.deepEqual(r.scopes, ['read', 'write'])
  assert.equal(r.tools[0]!.class, 'write') // not in the entry's reads table, no annotation seen yet: a change
})
