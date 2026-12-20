import { test } from 'node:test'
import { createApp } from './http.js'
import { ensureToken } from './config.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('probe digest route with the scoped plugin ctx', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, ensureToken(root))
    const main = ctx.agents.ensureMain()
    const r = await app.request(`/api/botcomputer/${main.id}/digest`, { method: 'POST', headers: { authorization: `Bearer ${ensureToken(root)}`, 'content-type': 'application/json' }, body: '{}' })
    console.log('PROBE digest status', r.status, (await r.text()).slice(0, 300))
    // the tick job, as the registry runs it
    const m = ctx.plugins.list().find((p) => p.id === 'botcomputer')!
    try { await m.jobs![0]!.run(ctx, new AbortController().signal); console.log('PROBE job ok') } catch (e) { console.log('PROBE job threw', String(e).slice(0, 200)) }
  } finally { cleanup() }
})
