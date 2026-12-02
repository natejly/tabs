import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from './http.js'
import { FakeClaude, makeCtx } from './testutil.js'

/** Reads the first `ms` of /events as text, then aborts. */
async function frames(app: ReturnType<typeof createApp>, qs: string): Promise<string> {
  const ac = new AbortController()
  const r = await app.request(`/events?${qs}`, { headers: { authorization: 'Bearer tok' }, signal: ac.signal })
  const rd = r.body!.getReader()
  let buf = ''
  const stop = setTimeout(() => ac.abort(), 300)
  try { for (;;) { const { done, value } = await rd.read(); if (done) break; buf += new TextDecoder().decode(value); if (buf.includes('event: entry') && buf.length > 0 && !qs.includes('wait')) { await new Promise((r) => setTimeout(r, 100)); break } } } catch { /* aborted */ }
  clearTimeout(stop); ac.abort(); void rd.cancel().catch(() => {})
  return buf
}

test('/events: a replay past the cap sends `resync` before the rows; under the cap it does not', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const a = ctx.agents.ensureMain()
    for (let i = 0; i < 1100; i++) ctx.tx.add(a.id, 's', { kind: 'notice', text: String(i) })
    const over = await frames(app, `agentId=${a.id}&since=1`)
    assert.ok(over.includes('event: resync'), 'over cap')
    assert.ok(over.indexOf('event: resync') < over.indexOf('event: entry'))
    const under = await frames(app, `agentId=${a.id}&since=200`) // 900 rows after
    assert.ok(under.includes('event: entry') && !under.includes('event: resync'), 'under cap')
    const fresh = await frames(app, `agentId=${a.id}`) // since=0: the client has nothing to be missing
    assert.ok(!fresh.includes('event: resync'), 'fresh connect')
  } finally { cleanup() }
})
