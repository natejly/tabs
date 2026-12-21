import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, test } from 'node:test'
import type { IntegrationsResponse } from '@boathouse/protocol'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { servers, type McpServer } from '../mcp/servers.js'
import integrations, { entries } from './index.js'
import raw from './catalog.json'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

function mk() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const app = new Hono()
  app.use('*', async (c, next) => { c.set('principal' as never, (c.req.header('x-who') === 'device' ? { kind: 'device', deviceId: 'phone' } : c.req.header('x-who') === 'cli' ? { kind: 'owner', via: 'cli' } : { kind: 'owner' }) as never); await next() })
  integrations.routes!(app, m.ctx)
  const get = async (who: 'owner' | 'device' | 'cli') => { const r = await app.request('/api/integrations', { headers: { 'x-who': who } }); assert.equal(r.status, 200); return { text: await r.text() } }
  const items = async (who: 'owner' | 'device' | 'cli') => (JSON.parse((await get(who)).text) as IntegrationsResponse).items
  const store = (url: string, extra: Partial<McpServer> = {}) => servers(m.ctx).put({ id: `s${Math.random().toString(36).slice(2, 8)}`, name: 'Stored', url, hash: 'h', tools: [], ...extra } as McpServer)
  return { ...m, get, items, store }
}

test('the owner gets every entry, in file order, with details', async () => {
  const s = mk()
  const list = await s.items('owner')
  assert.deepEqual(list.map((i) => i.id), (raw as { id: string }[]).map((e) => e.id))
  const linear = list.find((i) => i.id === 'linear')!
  assert.deepEqual(linear.server, { host: 'mcp.linear.app', path: '/mcp', variants: [{ id: 'full', name: 'Full access', path: '/mcp' }, { id: 'readonly', name: 'Read only', path: '/mcp/readonly' }] })
  assert.deepEqual(linear.auth, { kind: 'oauth', client: 'dcr' })
  assert.deepEqual(linear.tools, { riskyCount: 0, readsCount: 0 })
  assert.equal(linear.state, 'available')
  assert.equal(linear.status, 'unverified')
  assert.ok(linear.docs?.startsWith('https://'))
  assert.deepEqual(list.find((i) => i.id === 'context7')!.auth, { kind: 'none' })
})

test('the tabs CLI token gets the summary only, like a device', async () => {
  const s = mk()
  const list = await s.items('cli')
  assert.ok(list.length > 0)
  for (const i of list) { assert.equal(i.server, undefined); assert.equal(i.auth, undefined); assert.equal(i.tools, undefined) }
})

test('a paired device gets the summary only: no server, auth, tools or docs', async () => {
  const s = mk()
  const list = await s.items('device')
  assert.equal(list.length, (raw as unknown[]).length)
  for (const i of list) for (const k of ['server', 'auth', 'tools', 'docs']) assert.ok(!(k in i), `${i.id} has ${k}`)
  const text = (await s.get('device')).text
  assert.doesNotMatch(text, /mcp\.linear\.app|mcp\.notion\.com/)
  assert.ok(list.find((i) => i.id === 'notion')!.name)
})

test('stubs and slack are needs, with their blocker', async () => {
  const list = await mk().items('owner')
  for (const id of ['slack', 'atlassian', 'figma', 'microsoft-365', 'asana', 'hubspot']) {
    const i = list.find((x) => x.id === id)!
    assert.equal(i.state, 'needs', id)
    assert.ok(i.needs && i.blocker, id)
  }
  assert.ok(!('server' in list.find((x) => x.id === 'atlassian')!))
})

test('connected flips for a stored server whose URL differs only in case, trailing slash or default port', async () => {
  const s = mk()
  const state = async (id: string) => (await s.items('owner')).find((i) => i.id === id)!.state
  assert.equal(await state('notion'), 'available')
  s.store('https://MCP.Notion.com:443/mcp/')
  assert.equal(await state('notion'), 'connected')
  s.store('https://mcp.linear.app/mcp/readonly') // a variant URL counts
  assert.equal(await state('linear'), 'connected')
  assert.equal((await s.items('device')).find((i) => i.id === 'notion')!.state, 'connected')
})

test('a stored server with another URL, or a local command, leaves the entry available', async () => {
  const s = mk()
  s.store('https://mcp.notion.com/other')
  s.store('https://example.com/mcp')
  s.store('', { transport: 'stdio', stdio: { command: 'npx', args: ['-y', 'x'] } as never })
  const list = await s.items('owner')
  assert.equal(list.find((i) => i.id === 'notion')!.state, 'available')
  assert.equal(list.find((i) => i.id === 'sentry')!.state, 'available')
})

test('the body holds no token, query, client secret or stored server id', async () => {
  const s = mk()
  const id = 'srv-secret-id-1'
  servers(s.ctx).put({ id, name: 'Notion', url: 'https://mcp.notion.com/mcp', hash: 'h', tools: [], token: 'sealed-bearer-VALUE', oauth: { issuer: 'https://auth.notion.com', clientId: 'cid-123', clientSecret: 'sealed-client-secret-VALUE', access: 'sealed-access-VALUE', refresh: 'sealed-refresh-VALUE' } } as never)
  for (const who of ['owner', 'device'] as const) {
    const { text } = await s.get(who)
    for (const bad of ['sealed-', 'cid-123', id, 'auth.notion.com', 'clientSecret', 'token']) assert.ok(!text.includes(bad), `${who}: ${bad}`)
    assert.ok(!text.includes('?'), `${who}: query`)
  }
  assert.equal((await s.items('owner')).find((i) => i.id === 'notion')!.state, 'connected')
})

test('a catalog id equal to a built-in plugin id is dropped', () => {
  const s = mk()
  const data = [...(raw as Record<string, unknown>[]), { ...(raw as Record<string, unknown>[])[0], id: 'mcp' }]
  const ids = entries(s.ctx, data).map((e) => e.id)
  assert.ok(!ids.includes('mcp'))
  assert.equal(ids.length, (raw as unknown[]).length)
})

test('the integrations plugin cannot write the MCP server store or make a local command', async () => {
  // stdio.test.ts keeps the list of files that touch the store closed: this plugin must reach it only through the read-only module
  const here = path.dirname(fileURLToPath(import.meta.url))
  for (const f of fs.readdirSync(here).filter((n) => /\.(ts|json)$/.test(n) && !/\.test\.ts$/.test(n) && n !== 'testkit.ts')) {
    const src = fs.readFileSync(path.join(here, f), 'utf8')
    assert.ok(!/mcp\/servers\.js|mcp_servers|stdio|\.put\(|\.delete\(/.test(src), `${f} must not touch the server store or stdio`)
  }
  const mod = await import('../mcp/remoteurls.js')
  assert.deepEqual(Object.keys(mod), ['remoteUrls'])
  const s = mk()
  s.store('https://example.com/mcp', { oauth: { sealed: 'SEALED-CANARY' } } as unknown as Partial<McpServer>)
  s.store('', { transport: 'stdio', stdio: { command: 'node', args: [], env: {}, folders: [], unsandboxed: true } } as unknown as Partial<McpServer>)
  assert.deepEqual(mod.remoteUrls(s.ctx), ['https://example.com/mcp'])
})

test('the plugin is hidden, takes no tools and is registered as a built-in', async () => {
  const { BUILTIN } = await import('../builtin.js')
  const m = BUILTIN.find((p) => p.id === 'integrations')!
  assert.ok(m && m.hidden && m.tools.length === 0 && m.suggestable === false)
})
