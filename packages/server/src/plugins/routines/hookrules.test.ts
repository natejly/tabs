import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { open } from '../../secrets.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import { getPaths, handleDelivery, hookSecret, neutralize, passes, putHookConfig, render, replayHeld, signatureOk, listDeliveries } from './hookrules.js'

test('render, filters and signature are exact', () => {
  const root = { body: { a: { b: 'x' }, n: 2 }, headers: { 'x-ev': 'push' } }
  // Changed on purpose (P76 rest): values are now wrapped in a nonce tag and neutralized, so the old plain output no longer holds.
  assert.equal(render('{{body.a.b}}/{{headers.x-ev}}/{{body.n}}/{{body.nope}}', root, 'n1'), '<webhook-data-n1>x</webhook-data-n1>/<webhook-data-n1>push</webhook-data-n1>/<webhook-data-n1>2</webhook-data-n1>/')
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
    assert.match(JSON.stringify(claude.calls[0]), /pushed <webhook-data-[0-9a-f]+>main</)
    const log = listDeliveries(ctx, r.id)
    assert.deepEqual(log.map((d) => d.outcome), ['duplicate', 'accepted', 'filtered', 'rejected_signature'])
    assert.ok(!('authorization' in log[0]!.headers) && !('x-hub-signature-256' in log[0]!.headers))
    await new Promise((r) => setTimeout(r, 150)) // let the run the webhook started finish its audit write before the database closes (the extra secret read changed the timing)
  } finally { cleanup() }
})

test('neutralize, wildcard paths, new filter ops, base64 and prefixed signatures', () => {
  assert.equal(neutralize('$skill @bob\n/run'), '$\u200bskill @\u200bbob\n/\u200brun')
  assert.equal(render('{{body}}', { body: { t: '<webhook-data-x>' } }, 'n').includes('<webhook-data-x>'), false)
  const root = { body: { items: [{ n: 'a' }, { n: 'b' }], ref: 'refs/heads/main' }, headers: {}, query: { q: '1' } }
  assert.deepEqual(getPaths(root, 'body.items[].n'), ['a', 'b'])
  assert.ok(passes([{ path: 'body.items[].n', op: 'eq', value: 'b' }, { path: 'body.ref', op: 'startsWith', value: 'refs/heads/' }, { path: 'query.q', op: 'in', value: '0, 1' }], root))
  assert.ok(!passes([{ path: 'body.items[].n', op: 'ne', value: 'a' }], root))
  const b64 = crypto.createHmac('sha256', 's').update('hi').digest('base64')
  assert.ok(signatureOk('s', 'hi', `v1=${b64}`, 'base64', 'v1=') && !signatureOk('s', 'hi', b64, 'base64', 'v1='))
})

test('held replay: expired skipped, others handled like live deliveries, coalesce keeps the latest', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    putHookConfig(ctx, r.id, main, { skipOlderSec: 60, template: '{{body.n}}', dedupePath: 'body.id' })
    const got: string[] = []
    const mk = (n: number, receivedAt: number) => ({ routineId: r.id, receivedAt, headers: {}, body: JSON.stringify({ n, id: n }) })
    const out = await replayHeld(ctx, [mk(1, 0), mk(2, 990_000), mk(2, 995_000), { ...mk(3, 1_000_000), routineId: 'nope' }], (_i, t) => (got.push(t), true), 1_000_000)
    assert.deepEqual(out.map((o) => o.outcome), ['expired', 'accepted', 'duplicate', 'unknown'])
    assert.equal(got.length, 1)
    assert.deepEqual(listDeliveries(ctx, r.id).map((d) => d.outcome), ['duplicate', 'accepted', 'expired'])
  } finally { cleanup() }
})

test('webhook secret reference: resolved at use, an unreadable one or an empty one rejects, a pasted one still works', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    const sign = (k: string, raw: string) => 'sha256=' + crypto.createHmac('sha256', k).update(raw).digest('hex')
    const raw = '{"a":1}'
    const send = (secret: string | undefined, key: string) => handleDelivery(ctx, r, { headers: { 'x-hub-signature-256': sign(key, raw) }, query: {}, raw }, () => true, 1, secret).outcome
    putHookConfig(ctx, r.id, main, {}, 'pasted-secret')
    assert.equal(send(await hookSecret(ctx, r.id), 'pasted-secret'), 'accepted')
    putHookConfig(ctx, r.id, main, {}, '{{secret:gone:op://v/i/f}}')
    await assert.rejects(hookSecret(ctx, r.id)) // no such provider: the caller turns this into ''
    assert.equal(send('', ''), 'rejected_signature') // an empty key never matches, even for a signature made with an empty key
    assert.equal(send(undefined, 'x'), 'rejected_signature') // an unresolved reference fails closed
    assert.equal(send('real-from-op', 'real-from-op'), 'accepted') // what the provider returned
  } finally { cleanup() }
})
