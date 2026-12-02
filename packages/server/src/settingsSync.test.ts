import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { Settings } from '@boathouse/protocol'
import { ensureToken } from './config.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}

/** Reads /events until `done(buf)` or 5 s, then aborts. */
async function sse(url: string, done: (buf: string) => boolean): Promise<{ buf: Promise<string> }> {
  const ac = new AbortController()
  let buf = ''
  const r = await fetch(url, { signal: ac.signal })
  assert.equal(r.status, 200)
  const reader = r.body!.getReader()
  const dec = new TextDecoder()
  const buf$ = (async () => {
    const stop = setTimeout(() => ac.abort(), 5000)
    try { while (!done(buf)) { const { value, done: end } = await reader.read(); if (end) break; buf += dec.decode(value) } } catch { /* aborted */ }
    clearTimeout(stop); ac.abort(); return buf
  })()
  return { buf: buf$ }
}

test('settings: partial PUT keeps a concurrent side write; a whole-object PUT still works; every write publishes a settings event', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const dev = { authorization: 'Bearer dev-token', 'content-type': 'application/json' }
  const put = (body: unknown, h = owner) => fetch(base + '/api/settings', { method: 'PUT', headers: h, body: JSON.stringify(body) })
  const events: Settings[] = []
  const off = ctx.hub.subscribe((ch, p) => { if (ch === 'settings') events.push(p as Settings) })
  try {
    // (a) a side endpoint's write, then a desktop-style patch of a different key: both survive
    ctx.settings.put({ trustedDomains: ['example.com'] }, 'owner')
    const r = await put({ theme: 'dark', budget: { ntfy: false } })
    assert.equal(r.status, 200)
    const s = ctx.settings.get()
    assert.deepEqual(s.trustedDomains, ['example.com'])
    assert.equal(s.theme, 'dark')
    assert.equal(s.budget.ntfy, false)
    assert.ok(s.budget.hardStop !== undefined, 'nested budget keys not in the patch survive')

    // (b) an old client PUTs the whole object back (halted/capabilities ignored)
    const whole = { ...ctx.settings.get(), accent: 'red' }
    assert.equal((await put(whole)).status, 200)
    assert.equal(ctx.settings.get().accent, 'red')
    assert.deepEqual(ctx.settings.get().trustedDomains, ['example.com'])

    // (c) events: one per put, with the new settings; setHalted too
    assert.equal(events.at(-1)!.accent, 'red')
    const n = events.length
    ctx.settings.setHalted(true)
    assert.equal(events.length, n + 1)
    assert.equal(events.at(-1)!.halted, true)
    ctx.settings.setHalted(false)

    // delivered over /events to an owner and to a paired device (devices may GET /api/settings too)
    const ticket = async (h: Record<string, string>) => ((await (await fetch(base + '/api/events/ticket', { method: 'POST', headers: h })).json()) as { ticket: string }).ticket
    const o = await sse(`${base}/events?ticket=${await ticket(owner)}`, (b) => b.includes('event: settings') && b.includes('"theme":"light"'))
    const d = await sse(`${base}/events?ticket=${await ticket(dev)}`, (b) => b.includes('event: settings') && b.includes('"theme":"light"'))
    await new Promise((r) => setTimeout(r, 100))
    assert.equal((await put({ theme: 'light' }, dev)).status, 200)
    for (const b of [await o.buf, await d.buf]) assert.match(b, /event: settings\ndata: \{.*"theme":"light"/)
  } finally {
    off()
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})
