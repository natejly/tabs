import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from './config.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

/** Reads /events frames until `done(buffer)` or timeout; aborts the stream after. */
async function sse(url: string, done: (buf: string) => boolean): Promise<{ buf: Promise<string> }> {
  const ac = new AbortController()
  let buf = ''
  const r = await fetch(url, { signal: ac.signal })
  assert.equal(r.status, 200)
  const reader = r.body!.getReader()
  const dec = new TextDecoder()
  const buf$ = (async () => {
    const stop = setTimeout(() => ac.abort(), 8000)
    try { while (!done(buf)) { const { value, done: end } = await reader.read(); if (end) break; buf += dec.decode(value) } } catch { /* aborted */ }
    clearTimeout(stop); ac.abort(); return buf
  })()
  return { buf: buf$ }
}

test('cross-client: a device-token prompt streams live to an owner subscriber, and the reverse; /events pings', async () => {
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '50'
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([[text('one')], [text('two')]]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const j = JSON.stringify
  try {
    const main = ctx.agents.list().find((a) => a.isMain)!
    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: j({ url: 'http://home.ts.net' }) })).json()) as { code: string }
    const paired = await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: j({ code, label: 'Chrome', platform: 'web', machineId: 'm-chrome' }) })
    const { deviceToken } = (await paired.json()) as { deviceToken: string }
    const dev = { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' }
    const ticket = async (h: Record<string, string>) => ((await (await fetch(base + '/api/events/ticket', { method: 'POST', headers: h })).json()) as { ticket: string }).ticket
    const send = (h: Record<string, string>, messageId: string, t: string) => fetch(base + '/api/sendPrompt', { method: 'POST', headers: h, body: j({ agentId: main.id, messageId, text: t }) })

    // desktop-like owner stream sees the extension's prompt and the Bot's reply, plus pings
    const desk = await sse(`${base}/events?agentId=${main.id}&ticket=${await ticket(owner)}`, (b) => b.includes('from chrome') && b.includes('one') && b.includes('event: ping'))
    assert.equal((await send(dev, 'm1', 'from chrome')).status, 200)
    const a = await desk.buf
    assert.match(a, /event: entry[\s\S]*from chrome/)
    assert.match(a, /event: entry[\s\S]*one/)
    assert.match(a, /event: ping\ndata: \{\}/)

    // extension-like device stream (ticket) sees the desktop's prompt live
    const ext = await sse(`${base}/events?agentId=${main.id}&ticket=${await ticket(dev)}`, (b) => b.includes('from desktop') && b.includes('two'))
    assert.equal((await send(owner, 'm2', 'from desktop')).status, 200)
    const b = await ext.buf
    assert.match(b, /event: entry[\s\S]*from desktop/)
    assert.match(b, /event: entry[\s\S]*two/)
  } finally {
    delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})
