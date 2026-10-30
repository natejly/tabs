import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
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
