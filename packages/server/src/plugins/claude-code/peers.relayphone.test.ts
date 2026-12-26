import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { Hono } from 'hono'
import { RELAYED_PHONE_HEADER } from '../../auth.js'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { relay, type PeerRow } from './peers.js'

// sec-5-01, the home side: the link token is the owner's, so a request the owner did not make is marked for the linked server.
test('relay marks a paired phone\'s request for the linked server, and the owner\'s own is left alone', async () => {
  const seen: http.IncomingHttpHeaders[] = []
  const peer = http.createServer((req, res) => { if (!req.url!.startsWith('/device-proof')) seen.push(req.headers); res.end('{}') })
  await new Promise<void>((r) => peer.listen(0, '127.0.0.1', r))
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const row: PeerRow = { id: 'p1', name: 'Box', url: `http://127.0.0.1:${(peer.address() as AddressInfo).port}`, tokenSealed: seal(root, 'link-token'), pairedAt: 1 }
    const app = new Hono()
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: c.req.header('x-kind'), deviceId: 'ph' }); await next() })
    app.post('/r', (c) => relay(ctx, row, c, '/api/approvals/a1/resolve'))
    const go = (kind: string, extra: Record<string, string> = {}) => app.request('/r', { method: 'POST', headers: { 'x-kind': kind, 'content-type': 'application/json', ...extra }, body: '{"resolution":"always"}' })
    assert.equal((await go('device')).status, 200)
    assert.ok(seen[0]![RELAYED_PHONE_HEADER] !== undefined, 'a device caller is marked')
    assert.equal(seen[0]!.authorization, 'Bearer link-token')
    assert.equal((await go('owner')).status, 200)
    assert.equal(seen[1]![RELAYED_PHONE_HEADER], undefined, 'the owner is not')
    assert.equal((await go('owner', { [RELAYED_PHONE_HEADER]: '1' })).status, 200)
    assert.equal(seen[2]![RELAYED_PHONE_HEADER], undefined, 'a client cannot mark itself: only the relay builds the headers')
  } finally { peer.close(); cleanup() }
})
