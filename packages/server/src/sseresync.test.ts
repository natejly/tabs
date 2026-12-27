import assert from 'node:assert/strict'
import { test } from 'node:test'
import { skipAhead } from './db.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { Transcript } from './transcript.js'

/** Reads the first `ms` of /events as text, then aborts. */
async function frames(app: ReturnType<typeof createApp>, qs: string): Promise<string> {
  const ac = new AbortController()
  const r = await app.request(`/events?${qs}`, { headers: { authorization: 'Bearer tok' }, signal: ac.signal })
  const rd = r.body!.getReader()
  let buf = ''
  const stop = setTimeout(() => { ac.abort(); void rd.cancel().catch(() => {}) }, 300) // a stream with nothing to send ends only by the cancel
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

test('/events: a client with a position from other data gets `resync`: ahead of the server, or in the range an older database passed over', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const a = ctx.agents.ensureMain()
    const last = ctx.tx.add(a.id, 's', { kind: 'notice', text: 'in both' }).updatedSeq
    const asks = async (since: number) => (await frames(app, `agentId=${a.id}&since=${since}`)).includes('event: resync')
    assert.equal(await asks(last), false)
    assert.equal(await asks(last + 50_000), true, 'ahead')
    skipAhead(ctx.db, last + 50_000) // what a start does before it opens an older copy
    ctx.tx = new Transcript(ctx.db, ctx.hub)
    const now = ctx.tx.add(a.id, 's', { kind: 'notice', text: 'since then' }).updatedSeq
    assert.ok(now > last + 1_000_000)
    assert.equal(await asks(last + 50_000), true, 'the server is past it now, and still knows')
    assert.equal(await asks(last), false, 'a client that has only what both have just gets the rest')
    assert.equal(await asks(now), false)
  } finally { cleanup() }
})
