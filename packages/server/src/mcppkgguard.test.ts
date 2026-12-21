import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { goodFolder } from './fixtures/pkg/zip.js'
import { acceptChanges, manifestFor, netGuard, peek, servers } from './plugins/mcp/servers.js'
import { install, stage } from './plugins/packages/store.js'
import { fromFolder } from './plugins/packages/validate.js'
import { FakeClaude, makeCtx } from './testutil.js'

// sec-3-05: a package server's first connect and "accept changes" get the same public-host and no-redirect rules as a live session.
const hits: string[] = []
async function listen(handler: http.RequestListener): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer(handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) }
}
const cleanups: (() => unknown)[] = []
afterEach(async () => { netGuard.publicOnly = false; hits.length = 0; for (const c of cleanups.splice(0)) await c() })

async function pkgServer(url: string, extra: Record<string, unknown> = {}) {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const g = goodFolder()
  const man = JSON.parse(g['boathouse-plugin.json']!)
  man.mcp = [{ id: 'repl', name: 'Repl', url: 'https://mcp.acme.example/mcp', auth: 'none' }]
  const st = stage(m.ctx, { files: fromFolder({ ...g, 'boathouse-plugin.json': JSON.stringify(man) }), origin: { kind: 'file' } as never })
  await install(m.ctx, st.token!, st.preview.sha256)
  const id = 'acme-research-repl'
  servers(m.ctx).put({ ...servers(m.ctx).get(id)!, url, ...extra })
  m.ctx.plugins.register(manifestFor(m.ctx, servers(m.ctx).get(id)!))
  return { ...m, id, connect: (input: Record<string, unknown>) => m.ctx.plugins.get(`mcp:${id}`)!.connect!({} as never, input) }
}

test('first connect refuses a private address before any request leaves', async () => {
  const f = await listen((req, res) => { hits.push(req.url ?? ''); res.writeHead(500).end() })
  cleanups.push(f.close)
  const s = await pkgServer(f.url)
  netGuard.publicOnly = true
  await assert.rejects(s.connect({ step: 'review' }), /private or local/)
  assert.deepEqual(hits, [])
})

test('accepting changes re-checks the host too', async () => {
  const f = await listen((req, res) => { hits.push(req.url ?? ''); res.writeHead(500).end() })
  cleanups.push(f.close)
  const s = await pkgServer(f.url, { hash: 'h0', pending: { hash: 'h1', tools: [] } })
  netGuard.publicOnly = true
  await assert.rejects(acceptChanges(s.ctx, s.id, 'h1'), /private or local/)
  assert.deepEqual(hits, [])
})

test('a redirect from a package server is not followed (first connect and accept)', async () => {
  const inner = await listen((req, res) => { hits.push(`inner ${req.method}`); res.writeHead(200).end() })
  const outer = await listen((req, res) => { hits.push(`outer ${req.method}`); res.writeHead(307, { location: inner.url }).end() })
  cleanups.push(inner.close, outer.close)
  const s = await pkgServer(outer.url)
  await assert.rejects(s.connect({ step: 'review' }))
  assert.ok(hits.length > 0 && hits.every((h) => h.startsWith('outer')), hits.join(','))
  hits.length = 0
  servers(s.ctx).put({ ...servers(s.ctx).get(s.id)!, hash: 'h0', pending: { hash: 'h1', tools: [] } })
  await assert.rejects(acceptChanges(s.ctx, s.id, 'h1'))
  assert.ok(hits.length > 0 && hits.every((h) => h.startsWith('outer')), hits.join(','))
})

test('strict also holds when auth is a fetch function (the OAuth path)', async () => {
  const inner = await listen((req, res) => { hits.push(`inner ${req.method}`); res.writeHead(200).end() })
  const outer = await listen((req, res) => { hits.push(`outer ${req.method}`); res.writeHead(307, { location: inner.url }).end() })
  cleanups.push(inner.close, outer.close)
  await assert.rejects(peek(outer.url, ((u: string | URL, i?: RequestInit) => fetch(u, i)) as never, undefined, true))
  assert.ok(hits.length > 0 && hits.every((h) => h.startsWith('outer')), hits.join(','))
})
