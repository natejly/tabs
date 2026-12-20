import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { open } from '../../secrets.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import { passes, putHookConfig, render, signatureOk, listDeliveries } from './hookrules.js'

test('render, filters and signature are exact', () => {
  const root = { body: { a: { b: 'x' }, n: 2 }, headers: { 'x-ev': 'push' } }
  assert.equal(render('{{body.a.b}}/{{headers.x-ev}}/{{body.n}}/{{body.nope}}', root), 'x/push/2/')
  assert.ok(passes([{ path: 'headers.x-ev', op: 'eq', value: 'push' }, { path: 'body.a.b', op: 'contains', value: 'x' }], root))
  assert.ok(!passes([{ path: 'body.n', op: 'ne', value: '2' }], root))
  const sig = crypto.createHmac('sha256', 's').update('hi').digest('hex')
  assert.ok(signatureOk('s', 'hi', `sha256=${sig}`) && !signatureOk('s', 'hi!', sig) && !signatureOk('s', 'hi', undefined))
})

test('webhook: bad signature 401, filter and duplicate skipped, template reaches the run, log redacts auth', async () => {
  const claude = new FakeClaude([[text('quiet')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ allowWebhooks: true }, 'owner')
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Hook', prompt: 'look', trigger: { kind: 'webhook' } })
    const k = open(ctx.cfg.dataRoot, (ctx.scheduler.get(r.id) as unknown as { webhookSealed: string }).webhookSealed)
    putHookConfig(ctx, r.id, main, { template: 'pushed {{body.ref}}', filters: [{ path: 'headers.x-ev', op: 'eq', value: 'push' }], dedupePath: 'headers.x-id' }, 'topsecret')
    const app = createApp(ctx, 'tok')
    const post = (body: string, h: Record<string, string>, sig = crypto.createHmac('sha256', 'topsecret').update(body).digest('hex')) =>
      app.request(`/hooks/${r.id}?k=${k}`, { method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${sig}`, authorization: 'Bearer zzz', ...h } })
    assert.equal((await post('{"ref":"main"}', { 'x-ev': 'push' }, 'aa')).status, 401)
    assert.deepEqual(await (await post('{"ref":"main"}', { 'x-ev': 'issue' })).json(), { ok: true, skipped: 'filtered' })
    assert.equal((await post('{"ref":"main"}', { 'x-ev': 'push', 'x-id': '1' })).status, 202)
    assert.deepEqual(await (await post('{"ref":"main"}', { 'x-ev': 'push', 'x-id': '1' })).json(), { ok: true, skipped: 'duplicate' })
    await waitFor(() => claude.calls.length === 1)
    assert.match(JSON.stringify(claude.calls[0]), /pushed main/)
    const log = listDeliveries(ctx, r.id)
    assert.deepEqual(log.map((d) => d.outcome), ['duplicate', 'accepted', 'filtered', 'bad_signature'])
    assert.ok(!('authorization' in log[0]!.headers) && !('x-hub-signature-256' in log[0]!.headers))
  } finally { cleanup() }
})
