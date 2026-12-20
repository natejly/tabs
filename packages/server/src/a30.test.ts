import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import http from 'node:http'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from './config.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

const setup = async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { ctx, token, base, done: () => { server.close(); cleanup() } }
}

test('A30: a foreign Host or a cross-site POST without a bearer is refused on loopback', async () => {
  const { base, done } = await setup()
  try {
    assert.equal((await fetch(`${base}/health`)).status, 200)
    const code = await new Promise<number>((res) => http.get(base + '/health', { headers: { host: 'evil.example:4000' } }, (r) => { r.resume(); res(r.statusCode!) }))
    assert.equal(code, 403)
    const post = await fetch(`${base}/pair/complete`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'text/plain' }, body: '{}' })
    assert.equal(post.status, 403)
  } finally { done() }
})

test('A30: /pair/complete needs application/json', async () => {
  const { base, done } = await setup()
  try {
    const r = await fetch(`${base}/pair/complete`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"code":"1"}' })
    assert.equal(r.status, 415)
  } finally { done() }
})

test('A30: oversized prompt text is refused', async () => {
  const { base, token, done } = await setup()
  try {
    const r = await fetch(`${base}/api/sendPrompt`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: 'a', messageId: 'm', text: 'x'.repeat(1_000_001) }) })
    assert.equal(r.status, 400)
  } finally { done() }
})

test('A30: a stream that ends leaves no hub subscriber or activity viewer behind', async () => {
  const { ctx, token, base, done } = await setup()
  const hub = ctx.hub as unknown as { subs: Set<unknown> }
  const before = hub.subs.size
  try {
    const ac = new AbortController()
    const r = await fetch(`${base}/events?activity=1`, { signal: ac.signal, headers: { authorization: `Bearer ${token}` } })
    assert.equal(r.status, 200)
    await r.body!.getReader().read().catch(() => {})
    assert.equal(ctx.hub.activityViewers, 1)
    assert.equal(hub.subs.size, before + 1)
    ac.abort()
    await new Promise((res) => setTimeout(res, 100))
    assert.equal(ctx.hub.activityViewers, 0)
    assert.equal(hub.subs.size, before)
  } finally { done() }
})

test('A30: updatedSeq never goes back after a restart, even if the top rows are gone', async () => {
  const { ctx, done } = await setup()
  try {
    const { Transcript } = await import('./transcript.js')
    const a = ctx.tx.add('x', 's', { kind: 'user_message', text: 'hi' } as never)
    ctx.db.prepare('DELETE FROM entries').run()
    const again = new Transcript(ctx.db, ctx.hub)
    assert.ok(again.add('x', 's', { kind: 'user_message', text: 'yo' } as never).updatedSeq > a.updatedSeq)
  } finally { done() }
})

test('A30: lastTexts and lastFailed answer per Bot from the newest rows', async () => {
  const { ctx, done } = await setup()
  try {
    ctx.tx.add('b1', 's', { kind: 'user_message', text: 'one' } as never)
    ctx.tx.add('b1', 's', { kind: 'assistant_text', text: 'two', streaming: false } as never)
    ctx.tx.add('b2', 's', { kind: 'error', message: 'boom' } as never)
    assert.equal(ctx.tx.lastTexts().b1, 'two')
    assert.deepEqual(Object.keys(ctx.tx.lastFailed()), ['b2'])
  } finally { done() }
})
