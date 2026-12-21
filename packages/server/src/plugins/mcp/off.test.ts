import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { McpServer as SdkServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import mcp, { sweepSessions } from './index.js'
import { closeAll, liveIds, session } from './servers.js'

/** A streamable-HTTP MCP server with one tool; `connects` counts the sessions opened against it. */
async function fixture() {
  const sessions = new Map<string, StreamableHTTPServerTransport>()
  let connects = 0
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
    const sid = req.headers['mcp-session-id'] as string | undefined
    let t = sid ? sessions.get(sid) : undefined
    if (!t) {
      connects++
      t = new StreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID(), onsessioninitialized: (id) => { sessions.set(id, t!) } })
      const s = new SdkServer({ name: 'fx', version: '1' })
      s.registerTool('ping', { description: 'p' }, async () => ({ content: [{ type: 'text' as const, text: 'pong' }] }))
      await s.connect(t)
    }
    await t.handleRequest(req, res, body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, connects: () => connects, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) }
}

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const c of cleanups.splice(0)) await c() })

async function setup() {
  const f = await fixture()
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup, () => closeAll(m.ctx), f.close)
  const app = createApp(m.ctx, 'tok')
  const post = (p: string, body: unknown) => app.request(p, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const review = (await (await post('/api/apps/mcp/connect', { name: 'Fx', url: f.url })).json()) as { hash: string }
  const id = ((await (await post('/api/apps/mcp/connect', { step: 'approve', name: 'Fx', url: f.url, hash: review.hash })).json()) as { id: string }).id
  return { ...m, f, id }
}

test('mcp: boot does not contact an app switched off in Apps, and the sweep closes an open HTTP session when it is switched off', async () => {
  const s = await setup()
  await session(s.ctx, s.id)
  assert.deepEqual(liveIds(s.ctx), [s.id])
  sweepSessions(s.ctx)
  assert.deepEqual(liveIds(s.ctx), [s.id], 'on: the sweep leaves a live HTTP session alone')
  s.ctx.settings.put({ disabledPlugins: [`mcp:${s.id}`] }, 'owner')
  sweepSessions(s.ctx)
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(liveIds(s.ctx), [], 'off: the open session was closed')
  const seen = s.f.connects()
  const stop = mcp.start!(s.ctx) as () => Promise<void>
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(liveIds(s.ctx), [], 'off: boot opened no session')
  assert.equal(s.f.connects(), seen, 'off: nothing reached the server')
  await stop()
})
