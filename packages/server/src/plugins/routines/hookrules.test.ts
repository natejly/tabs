import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { open } from '../../secrets.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import fs from 'node:fs'
import path from 'node:path'
import { admit, state } from './hookgate.js'
import { getPaths, neutralize, passes, putHookConfig, render, replayHeld, handleDelivery, hookSecret, signatureOk, listDeliveries, logDelivery, LOG_FILE_MAX } from './hookrules.js'

const replayHeldO = async (...a: Parameters<typeof replayHeld>) => (await replayHeld(...a)).map((o) => o.outcome)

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
    ctx.settings.put({ allowWebhooks: true }, 'owner')
    const k = open(ctx.cfg.dataRoot, (ctx.scheduler.get(r.id) as unknown as { webhookSealed: string }).webhookSealed)
    putHookConfig(ctx, r.id, main, { skipOlderSec: 60, template: '{{body.n}}', dedupePath: 'body.id' })
    const got: string[] = []
    const mk = (n: number, receivedAt: number) => ({ routineId: r.id, receivedAt, headers: {}, query: { k }, body: JSON.stringify({ n, id: n }) })
    const out = await replayHeld(ctx, [mk(1, 0), mk(2, 990_000), mk(2, 995_000), { ...mk(3, 1_000_000), routineId: 'nope' }], (_i, t) => (got.push(t), true), 1_000_000)
    assert.deepEqual(out.map((o) => o.outcome), ['expired', 'accepted', 'duplicate', 'unknown'])
    assert.equal(got.length, 1)
    assert.deepEqual(listDeliveries(ctx, r.id).map((d) => d.outcome), ['duplicate', 'accepted', 'expired'])
  } finally { cleanup() }
})

test('sec-5-07: a replayed delivery passes the same gate as a live one: switch, secret, limits, and the secret never reaches the log or the prompt', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    const k = open(ctx.cfg.dataRoot, (ctx.scheduler.get(r.id) as unknown as { webhookSealed: string }).webhookSealed)
    putHookConfig(ctx, r.id, main, { template: '{{request}}' })
    const fired: string[] = []
    const fire = (_i: string, t: string) => (fired.push(t), true)
    const item = (q?: Record<string, string>) => ({ routineId: r.id, receivedAt: 1, headers: {}, ...(q ? { query: q } : {}), body: '{"a":1}' })
    // allowWebhooks is off: nothing runs, whatever the secret
    ctx.settings.put({ allowWebhooks: false }, 'owner')
    assert.deepEqual(await replayHeldO(ctx, [item({ k })], fire, 5), ['disabled'])
    ctx.settings.put({ allowWebhooks: true }, 'owner')
    // no secret, a wrong one, a near miss, a different case, and a routine that does not exist: all refused, nothing runs
    const bad = [item(), item({ k: 'wrong' }), item({ k: k.slice(0, -1) }), item({ k: k.toUpperCase() }), item({ k: `${k} ` }), { ...item({ k }), routineId: 'nope' }]
    assert.deepEqual(await replayHeldO(ctx, bad, fire, 5), bad.map(() => 'unknown'))
    assert.equal(fired.length, 0)
    // the right secret runs, and k is stripped before logging or templating
    assert.deepEqual(await replayHeldO(ctx, [item({ k, x: '1' })], fire, 5), ['accepted'])
    assert.ok(!fired.join('').includes(k) && !JSON.stringify(listDeliveries(ctx, r.id)).includes(k))
    // the routine's own minute window applies: 60 a minute, the rest come back rate_limited
    const many = await replayHeldO(ctx, Array.from({ length: 80 }, () => item({ k })), fire, 5)
    assert.ok(many.includes('rate_limited'))
    assert.equal(fired.length, 60, `the routine's own window (60 a minute), not a per-source cap, limits replay: ${fired.length}`)
  } finally { cleanup() }
})

test('sec-4-08: deliveries are appended, not rewritten; the file rotates; the old in-document log moves over', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    const doc = ctx.store<{ id: string; agentId: string; log?: unknown[] }>('routinehooks')
    doc.put({ id: r.id, agentId: main, log: [{ at: 1, outcome: 'accepted', signature: 'none', query: {}, headers: {}, body: 'old' }] })
    logDelivery(ctx, r, { headers: {}, query: {}, raw: 'x'.repeat(100_000) }, 'accepted', 2)
    assert.equal((doc.get(r.id) as { log?: unknown[] }).log, undefined, 'the document no longer carries the log')
    assert.deepEqual(listDeliveries(ctx, r.id).map((d) => d.at), [2, 1])
    assert.ok(listDeliveries(ctx, r.id)[0]!.body.length <= 8 * 1024, 'a logged body is capped small')
    // write 5 MB of deliveries: the files stay bounded and the newest entries are readable
    const dir = path.join(ctx.cfg.dataRoot, 'webhook-log')
    for (let i = 3; i < 700; i++) logDelivery(ctx, r, { headers: {}, query: {}, raw: 'y'.repeat(7000) }, 'accepted', i)
    const size = fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0)
    assert.ok(size <= 2 * LOG_FILE_MAX + 20_000, `bounded: ${size}`)
    const got = listDeliveries(ctx, r.id)
    assert.equal(got[0]!.at, 699)
    assert.equal(got.length, 50)
    // a hostile id cannot leave the folder
    logDelivery(ctx, { id: '../../x', agentId: main }, { headers: {}, query: {}, raw: 'z' }, 'accepted', 1)
    assert.ok(fs.readdirSync(dir).every((f) => !f.includes('/')) && !fs.existsSync(path.join(ctx.cfg.dataRoot, '..', 'x.jsonl')))
  } finally { cleanup() }
})

test('sec-4-03: wrong keys from a shared source cannot lock out keyed senders; sources are bounded; a 200-item replay is limited by the routine window, not a per-source cap', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    const k = open(ctx.cfg.dataRoot, (ctx.scheduler.get(r.id) as unknown as { webhookSealed: string }).webhookSealed)
    ctx.settings.put({ allowWebhooks: true }, 'owner')
    // 100 wrong keys from the one shared key ('loopback': no usable X-Forwarded-For): the wrong ones are limited, the keyed sender is still admitted
    const bad = Array.from({ length: 100 }, () => admit(ctx, { id: r.id, k: 'nope', src: 'loopback' }, 1000))
    assert.equal(bad.filter((a) => !a.ok && a.refusal.reason === 'rate_limited').length, 70)
    assert.equal(admit(ctx, { id: r.id, k, src: 'loopback' }, 1000).ok, true)
    // a forged header per request cannot grow the counters without bound
    for (let i = 0; i < 12_000; i++) admit(ctx, { id: r.id, k: 'nope', src: `10.${i >> 8}.${i & 255}.1` }, 2000)
    assert.ok((state(ctx).bad as unknown as { w: Map<string, unknown> }).w.size <= 5001)
    // replay: 200 items with the right key, one source: the routine's 60 a minute is the limit
    const fired: string[] = []
    const out = await replayHeldO(ctx, Array.from({ length: 200 }, () => ({ routineId: r.id, receivedAt: 1, headers: {}, query: { k, n: String(Math.random()) }, body: '{"a":1}' })), (_i, t) => (fired.push(t), true), 100_000)
    assert.ok(fired.length >= 55 && fired.length <= 60, `got ${fired.length}`)
    assert.equal(out.length - out.filter((o) => o === 'rate_limited').length, fired.length)
  } finally { cleanup() }
})

test('sec-4-03: a flood of forged sources cannot reset a real sender\'s counter (new sources overflow into one shared bucket instead of evicting)', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  try {
    const w = state(ctx).perSource
    for (let i = 0; i < 29; i++) assert.equal(w.hit('real', 30, 60_000, 1000), 0)
    for (let i = 0; i < 6000; i++) w.hit(`10.${i >> 8}.${i & 255}.1`, 30, 60_000, 1000) // forged sources fill the table
    assert.equal(w.hit('real', 30, 60_000, 1000), 0) // 30th
    assert.ok(w.hit('real', 30, 60_000, 1000) > 0, 'the real sender is still at its limit: its counter was not evicted')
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
