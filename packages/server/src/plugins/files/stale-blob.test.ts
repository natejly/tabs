import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mock, test } from 'node:test'
import { log } from '../../log.js'
import { putBlob } from '../../uploads/blobs.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { pptx } from '../../uploads/fixtures/make-fixtures.js'
import { adoptDelivered } from './deliver.js'
import { diskFiles } from './disk.js'
import { files } from './tools.js'
import { filesDir } from './paths.js'

const A = { authorization: 'Bearer tok' }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const get = async (app: ReturnType<typeof createApp>, url: string) => {
  let r = await app.request(url, { headers: A })
  if (r.status === 302) r = await app.request(r.headers.get('location')!, { headers: A })
  return r
}

test('a file rewritten from outside after it was captured mid-write is served fresh, not from the stale blob', { timeout: 30_000 }, async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, ref = { id: a, shared: false }, app = createApp(ctx, 'tok')
    const dir = filesDir(ctx.cfg.dataRoot, ref), abs = path.join(dir, 'deck.pptx'), full = pptx()
    ctx.plugins.start() // wires the adopted hook
    diskFiles(ctx).ensure(ref)
    fs.writeFileSync(abs, full.subarray(0, 40)) // captured while Claude Code was still writing: a truncated zip
    const f = await adoptDelivered(ctx, a, 'deck.pptx')
    assert.ok(f.blobId, 'the partial capture became a blob entry')
    fs.writeFileSync(abs, full.subarray(0, full.length >> 1)) // the real write lands in two chunks
    fs.appendFileSync(abs, full.subarray(full.length >> 1))
    await sleep(700)
    diskFiles(ctx).reconcile(ref)
    for (let i = 0; i < 50 && !files(ctx).get(f.id)?.blobId; i++) await sleep(100) // re-extracted into a fresh blob
    const r = await get(app, `/api/files/${f.id}/blob`)
    assert.equal(r.status, 200)
    const body = Buffer.from(await r.arrayBuffer())
    assert.ok(body.length > 0)
    assert.ok(body.equals(full), `served ${body.length} bytes, disk has ${full.length}`)
  } finally { cleanup() }
})

test('a blob-backed file rewritten on disk never 404s on /blob while it is re-extracted', { timeout: 30_000 }, async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, ref = { id: a, shared: false }, app = createApp(ctx, 'tok')
    const dir = filesDir(ctx.cfg.dataRoot, ref), abs = path.join(dir, 'deck.pptx'), full = pptx()
    ctx.plugins.start()
    diskFiles(ctx).ensure(ref)
    fs.writeFileSync(abs, full)
    const f = await adoptDelivered(ctx, a, 'deck.pptx')
    const old = files(ctx).get(f.id)!.blobId
    assert.ok(old)
    const next = Buffer.concat([full, Buffer.from('x')]) // new bytes, same name
    fs.writeFileSync(abs, next)
    const seen: number[] = []
    for (let i = 0; i < 150; i++) {
      diskFiles(ctx).reconcile(ref)
      const r = await get(app, `/api/files/${f.id}/blob`)
      seen.push(r.status)
      if (files(ctx).get(f.id)?.blobId !== old) break
      await sleep(30)
    }
    assert.notEqual(files(ctx).get(f.id)?.blobId, old, 're-extracted into a fresh blob')
    assert.ok(seen.every((s) => s === 200), `statuses: ${seen.join(',')}`)
    const r = await get(app, `/api/files/${f.id}/blob`)
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(next))
  } finally { cleanup() }
})

test('a 0-byte blob whose row says size > 0 is refused as still being written', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const blobId = putBlob(ctx.cfg.dataRoot, Buffer.alloc(0))
    files(ctx).put({ id: 'f1', agentId: a, name: 'deck.pptx', path: 'deck.pptx', kind: 'other', version: 1, text: '', blobId, size: 99, author: 'bot', createdAt: 1, updatedAt: 1 })
    assert.equal((await app.request(`/api/blobs/${blobId}`, { headers: A })).status, 409)
  } finally { cleanup() }
})

// A refresh whose new copy cannot be stored (blob dir read-only) is retried at 1s/2s/4s; the old copy keeps serving.
const RETRIES = [1_000, 2_000, 4_000]
async function failingRefresh(run: (x: { f: { id: string }; old: string; next: Buffer; ctx: ReturnType<typeof makeCtx>['ctx']; app: ReturnType<typeof createApp>; blobs: string; sched: number[]; fire: (ms: number) => void; warn: ReturnType<typeof mock.method>; waitFor: (c: () => boolean) => Promise<void> }) => Promise<void>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const blobs = path.join(ctx.cfg.dataRoot, 'blobs'), realSet = globalThis.setTimeout, sched: number[] = [], held = new Map<number, () => void>()
  const fire = (ms: number) => { const fn = held.get(ms); assert.ok(fn, `no retry waiting at ${ms}ms`); held.delete(ms); fn() }
  try {
    const a = ctx.agents.ensureMain().id, ref = { id: a, shared: false }, app = createApp(ctx, 'tok')
    const abs = path.join(filesDir(ctx.cfg.dataRoot, ref), 'deck.pptx'), full = pptx()
    ctx.plugins.start()
    diskFiles(ctx).ensure(ref)
    fs.writeFileSync(abs, full)
    const f = await adoptDelivered(ctx, a, 'deck.pptx')
    const old = files(ctx).get(f.id)!.blobId!
    fs.chmodSync(blobs, 0o500) // staging the new blob now throws
    const next = Buffer.concat([full, Buffer.from('x')])
    fs.writeFileSync(abs, next)
    const old60 = new Date(Date.now() - 60_000); fs.utimesSync(abs, old60, old60) // quiet already: no settle timer
    // only the 1s/2s/4s retry timers are held back (the rest of the app keeps real timers); `fire(ms)` runs the one waiting at that delay
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) => {
      if (!RETRIES.includes(ms!)) return (realSet as any)(fn, ms, ...args)
      sched.push(ms!); held.set(ms!, fn); return { unref() {}, ref() {}, hasRef: () => false }
    }) as any
    const warn = mock.method(log, 'warn', () => {})
    const waitFor = async (c: () => boolean) => { for (const end = Date.now() + 10_000; Date.now() < end && !c();) await new Promise((r) => setImmediate(r)); assert.ok(c(), 'timed out waiting') }
    diskFiles(ctx).reconcile(ref)
    await run({ f, old, next, ctx, app, blobs, sched, fire, warn, waitFor })
  } finally {
    globalThis.setTimeout = realSet
    mock.restoreAll()
    try { fs.chmodSync(blobs, 0o700) } catch { /* never created */ }
    cleanup()
  }
}

test('a failed refresh save is retried with backoff, then swaps in the new copy; old copy serves meanwhile; no warning', { timeout: 30_000 }, async () => {
  await failingRefresh(async ({ f, old, next, ctx, app, blobs, sched, fire, warn, waitFor }) => {
    await waitFor(() => sched.length === 1) // attempt 1 failed
    assert.ok(diskFiles(ctx).stale(f.id))
    let r = await get(app, `/api/files/${f.id}/blob`)
    assert.equal(r.status, 200); assert.ok(Buffer.from(await r.arrayBuffer()).equals(next), 'never a 404 while failing: serves the disk copy')
    fire(1_000)
    await waitFor(() => sched.length === 2) // attempt 2 failed
    fs.chmodSync(blobs, 0o700)
    fire(2_000) // attempt 3 succeeds
    await waitFor(() => files(ctx).get(f.id)?.blobId !== old)
    assert.ok(!diskFiles(ctx).stale(f.id))
    r = await get(app, `/api/files/${f.id}/blob`)
    assert.equal(r.status, 200); assert.ok(Buffer.from(await r.arrayBuffer()).equals(next))
    assert.deepEqual(sched, [1_000, 2_000])
    assert.equal(warn.mock.callCount(), 0)
  })
})

test('a refresh that fails all 4 tries keeps the old copy, warns once, and stops retrying', { timeout: 30_000 }, async () => {
  await failingRefresh(async ({ f, old, next, ctx, app, sched, fire, warn, waitFor }) => {
    await waitFor(() => sched.length === 1)
    fire(1_000); await waitFor(() => sched.length === 2)
    fire(2_000); await waitFor(() => sched.length === 3)
    assert.equal(warn.mock.callCount(), 0)
    fire(4_000) // 4th and last attempt
    await waitFor(() => warn.mock.callCount() === 1)
    for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r))
    assert.deepEqual(sched, RETRIES)
    assert.equal(warn.mock.callCount(), 1)
    assert.match(String(warn.mock.calls[0].arguments[1]), /previous stored copy.*4 tries/)
    assert.ok(diskFiles(ctx).stale(f.id))
    assert.equal(files(ctx).get(f.id)?.blobId, old)
    const r = await get(app, `/api/files/${f.id}/blob`)
    assert.equal(r.status, 200); assert.ok(Buffer.from(await r.arrayBuffer()).equals(next), 'still served (the disk copy), never a 404')
  })
})
