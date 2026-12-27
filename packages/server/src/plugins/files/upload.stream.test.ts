import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import type { AttachmentRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { disk } from '../../uploads/blobs.js'
import { MB, MESSAGE_TEXT_CHARS, NATIVE_PDF_BYTES } from '../../uploads/limits.js'
import { extractNow } from '../../uploads/parse.js'
import { readUpload } from '../../uploads/multipart.js'
import { commitBlob, discardStaged, stageBuffer, stageStream } from '../../uploads/blobs.js'
import { hello, pdf } from '../../uploads/fixtures/make-fixtures.js'
import { attachments, claim, content, type Attachment } from './attach.js'
import { diskFiles } from './disk.js'

const A = { authorization: 'Bearer tok' }
type App = ReturnType<typeof createApp>
function withCtx(fn: (x: { ctx: Ctx; a: string; app: App }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return fn({ ctx, a: ctx.agents.ensureMain().id, app: createApp(ctx, 'tok') }).finally(cleanup)
}
const blobDir = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'blobs')
const blobs = (ctx: Ctx) => { try { return fs.readdirSync(blobDir(ctx)) } catch { return [] } }
const BOUNDARY = 'xBOUNDARYx'
const CT = `multipart/form-data; boundary=${BOUNDARY}`
/** A multipart body made on the fly: never more than one chunk in memory. `hash` sees every payload byte. */
function body(agentId: string, name: string, total: number, hash?: crypto.Hash, failAt = Infinity): Readable {
  const chunk = Buffer.alloc(MB, 'abcdefghi\n')
  let sent = 0, head = true
  return new Readable({
    read() {
      if (head) {
        head = false
        return void this.push(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="agentId"\r\n\r\n${agentId}\r\n--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`)
      }
      if (sent >= failAt) return void this.destroy(new Error('client went away'))
      if (sent >= total) { this.push(`\r\n--${BOUNDARY}--\r\n`); return void this.push(null) }
      const n = Math.min(MB, total - sent)
      const c = n === MB ? chunk : chunk.subarray(0, n)
      hash?.update(c)
      sent += n
      this.push(c)
    },
  })
}

test('a 300 MB file streams to the blob store: right hash, bounded memory, no temp left, no Buffer of the file', { timeout: 120_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const h = crypto.createHash('sha256')
  const total = 300 * MB
  let peak = 0, peakHeap = 0
  const base = process.memoryUsage()
  const src = body(a, 'huge.txt', total, h)
  const sample = setInterval(() => { const m = process.memoryUsage(); peak = Math.max(peak, m.rss - base.rss); peakHeap = Math.max(peakHeap, m.heapUsed + m.arrayBuffers - base.heapUsed - base.arrayBuffers) }, 20)
  const r = await app.request('/api/attachments', { method: 'POST', headers: { ...A, 'content-type': CT }, body: Readable.toWeb(src) as ReadableStream, duplex: 'half' } as RequestInit)
  clearInterval(sample)
  assert.equal(r.status, 200)
  const ref = await r.json() as AttachmentRef
  assert.equal(ref.size, total)
  const row = attachments(ctx).get(ref.id)!
  assert.equal(row.blobId, h.digest('hex'))
  assert.equal(fs.statSync(path.join(blobDir(ctx), row.blobId!)).size, total)
  assert.match(row.text, /Showing the first .* characters of 300 MB; the full file is attached/)
  assert.deepEqual(blobs(ctx), [row.blobId]) // temp file gone
  // heap + array buffers is the real footprint; rss also holds GC/allocator slack, so it only gets a looser bound (a buffered 300 MB file would blow both)
  assert.ok(peakHeap < 100 * MB, `heap + buffers grew by ${Math.round(peakHeap / MB)} MB while streaming 300 MB`)
  assert.ok(peak < 220 * MB, `rss grew by ${Math.round(peak / MB)} MB`)
}))

test('an aborted upload removes its temp file and leaves no row', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(readUpload(body(a, 'x.txt', 50 * MB, undefined, 5 * MB), CT, ctx.cfg.dataRoot), /client went away/)
  assert.deepEqual(blobs(ctx), [])
  await assert.rejects(readUpload(Readable.from([Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="x.txt"\r\n\r\npartial`)]), CT, ctx.cfg.dataRoot), /cut off/)
  assert.deepEqual(blobs(ctx), [])
  assert.equal(diskFiles(ctx).list(a).length, 0)
}))

test('sec-5-10: an upload past the ceiling is refused while it streams and leaves no temp file', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(readUpload(body(a, 'big.bin', 8 * MB), CT, ctx.cfg.dataRoot, 4 * MB), /too large/)
  assert.deepEqual(blobs(ctx), [])
  const ok = await readUpload(body(a, 'ok.bin', 2 * MB), CT, ctx.cfg.dataRoot, 4 * MB)
  assert.ok(ok.file)
  discardStaged(ok.file!.staged)
}))

test('a refused upload (unknown Bot, bad type) leaves no temp file', () => withCtx(async ({ ctx, a, app }) => {
  const post = (id: string, name: string) => app.request('/api/attachments', { method: 'POST', headers: { ...A, 'content-type': CT }, body: Readable.toWeb(body(id, name, 2 * MB)) as ReadableStream, duplex: 'half' } as RequestInit)
  assert.equal((await post('nope', 'x.txt')).status, 404)
  assert.equal((await post(a, 'x.exe')).status, 400)
  assert.deepEqual(blobs(ctx), [])
}))

test('25 attachments in one message are accepted and all reach the Bot', () => withCtx(async ({ ctx, a, app }) => {
  const ids: string[] = []
  for (let i = 0; i < 25; i++) {
    const f = new FormData(); f.set('agentId', a); f.set('file', new File([`note ${i}`], `n${i}.md`))
    const r = await app.request('/api/attachments', { method: 'POST', headers: A, body: f })
    assert.equal(r.status, 200)
    ids.push(((await r.json()) as AttachmentRef).id)
  }
  const refs = claim(ctx, a, ids, 's')
  assert.equal(refs.length, 25)
  const r = await content(ctx, refs, { documents: true })
  assert.equal(r.native.length, 25)
  assert.match(JSON.stringify(r.native[24]), /note 24/)
}))

test('disk nearly full: a clear refusal, and nothing is written', () => withCtx(async ({ ctx, a, app }) => {
  const real = disk.free
  disk.free = () => 100 * MB
  try {
    const f = new FormData(); f.set('agentId', a); f.set('file', new File(['hi'], 'a.md'))
    const r = await app.request('/api/attachments', { method: 'POST', headers: A, body: f })
    assert.equal(r.status, 507)
    assert.match(((await r.json()) as { error: string }).error, /disk is nearly full \(100 MB free, 500 MB needed\)/)
    disk.free = () => 10_000 * MB
    const big = new Request('http://x/y', { method: 'POST', headers: { 'content-length': String(6_000 * MB) } })
    void big
    f.set('file', new File(['hi'], 'a.md'))
    assert.equal((await app.request('/api/attachments', { method: 'POST', headers: A, body: f })).status, 200)
    // a known incoming size needs 2x free
    const f2 = new FormData(); f2.set('agentId', a); f2.set('file', new File(['hi'], 'b.md'))
    const r2 = await app.request('/api/attachments', { method: 'POST', headers: { ...A, 'content-length': String(6_000 * MB) }, body: f2 })
    assert.equal(r2.status, 507)
  } finally { disk.free = real }
  assert.ok(blobs(ctx).every((n) => !n.startsWith('.up-')))
}))

/** As a web stream that may be cancelled halfway (Readable.toWeb throws then). */
const web = (src: Readable): ReadableStream<Uint8Array> => { const it = src[Symbol.asyncIterator](); return new ReadableStream({ async pull(c) { const x = await it.next(); if (x.done) c.close(); else c.enqueue(x.value) }, async cancel() { src.destroy() } }, { highWaterMark: 0 }) }
test('a disk that fills up while a file of unknown length arrives: a clear refusal and no half file', () => withCtx(async ({ ctx, a, app }) => {
  const real = disk.free
  let asked = 0
  disk.free = () => (++asked < 4 ? 10_000 * MB : 300 * MB) // room at the start, gone after some 48 MB
  try {
    const r = await app.request('/api/attachments', { method: 'POST', headers: { ...A, 'content-type': CT }, body: web(body(a, 'huge.txt', 200 * MB)), duplex: 'half' } as RequestInit)
    assert.equal(r.status, 507)
    assert.match(((await r.json()) as { error: string }).error, /disk is nearly full \(300 MB free/)
  } finally { disk.free = real }
  assert.deepEqual(blobs(ctx), [])
  assert.equal(attachments(ctx).list().length, 0)
}))

test('a write the system refuses for lack of space reads the same, and leaves nothing', () => withCtx(async ({ ctx }) => {
  const proto = Object.getPrototypeOf(await fs.promises.open('/dev/null', 'r').then(async (h) => { await h.close(); return h })) as { write: unknown }
  const was = proto.write
  proto.write = async () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }) }
  try { await assert.rejects(stageBuffer(ctx.cfg.dataRoot, Buffer.from('x')), /disk is nearly full/) } finally { proto.write = was }
  assert.deepEqual(blobs(ctx), [])
}))

test('a stored original is served a chunk at a time, with its length', { timeout: 120_000 }, () => withCtx(async ({ ctx, app }) => {
  const total = 300 * MB, piece = Buffer.alloc(MB, 'served\n')
  const st = await stageStream(ctx.cfg.dataRoot, (function* () { for (let i = 0; i < 300; i++) yield piece })())
  const id = await commitBlob(ctx.cfg.dataRoot, st)
  const base = process.memoryUsage()
  let peak = 0, got = 0
  const h = crypto.createHash('sha256')
  const r = await app.request(`/api/blobs/${id}`, { headers: A })
  assert.equal(r.headers.get('content-length'), String(total))
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { got += c.length; h.update(c); const m = process.memoryUsage(); peak = Math.max(peak, m.heapUsed + m.arrayBuffers - base.heapUsed - base.arrayBuffers) }
  assert.equal(got, total)
  assert.equal(h.digest('hex'), id)
  assert.ok(peak < 100 * MB, `heap + buffers grew by ${Math.round(peak / MB)} MB while sending 300 MB`)
}))

test('bodies held in memory stay capped at 64 MB; only the routes that write to disk take more, and only from a signed-in caller', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const send = (method: string, url: string, headers: Record<string, string>, mb: number) => {
    let left = mb, read = 0
    const src = new ReadableStream<Uint8Array>({ pull(c) { if (!left--) return c.close(); read++; c.enqueue(new Uint8Array(MB)) } }, { highWaterMark: 0 })
    return Promise.resolve(app.request(url, { method, headers, body: src, duplex: 'half' } as RequestInit)).then(async (r) => ({ status: r.status, error: ((await r.json()) as { error: string }).error, read: () => read }))
  }
  const json = { ...A, 'content-type': 'application/json' }
  assert.equal((await app.request('/api/sendPrompt', { method: 'POST', headers: { ...json, 'content-length': String(65 * MB) }, body: '{}' })).status, 413)
  const chunked = await send('POST', '/api/sendPrompt', { ...json, 'transfer-encoding': 'chunked' }, 80)
  assert.equal(chunked.status, 413)
  assert.match(chunked.error, /too large to send in one request/)
  assert.ok(chunked.read() < 70, 'reading stopped at the cap')
  const f = diskFiles(ctx).list(a)[0]
  assert.equal(f, undefined)
  const save = await send('PUT', '/api/files/none/office?baseVersion=1', { ...A, 'transfer-encoding': 'chunked' }, 80)
  assert.equal(save.status, 404) // past the cap check, to the route's own answer
  const stranger = await send('PUT', '/api/files/none/office?baseVersion=1', { 'transfer-encoding': 'chunked' }, 80)
  assert.equal(stranger.status, 401)
  assert.equal(stranger.read(), 0, 'nothing of it was read')
  const up = await send('POST', '/api/attachments', { 'content-type': CT, 'transfer-encoding': 'chunked' }, 80)
  assert.deepEqual([up.status, up.read()], [401, 0])
}))

test('pdf over the text budget keeps whole pages and says the full file is attached', async () => {
  const r = await extractNow('pdf', pdf(['first page text', 'second page text', 'third']), 20)
  assert.equal(r.pages, 3)
  assert.match(r.text, /^--- page 1 ---[\s\S]*first page text[\s\S]*\[Showing the first 1 of 3 pages; the full file is attached\]$/)
  assert.ok(!r.text.includes('second'))
})

test('request builder: many huge PDFs and lots of text never exceed the request budget, and the rest are listed', () => withCtx(async ({ ctx, a, app }) => {
  const refs: AttachmentRef[] = []
  for (let i = 0; i < 12; i++) {
    const f = new FormData(); f.set('agentId', a); f.set('file', new File([new Uint8Array(pdf([`doc ${i} ${'z'.repeat(1000)}`]))], `d${i}.pdf`))
    const ref = await (await app.request('/api/attachments', { method: 'POST', headers: A, body: f })).json() as AttachmentRef
    attachments(ctx).put({ ...attachments(ctx).get(ref.id)!, size: 6 * MB }) // pretend each PDF is 6 MB: only 3 fit the 20 MB native budget
    refs.push({ ...ref, size: 6 * MB })
  }
  for (let i = 0; i < 12; i++) {
    const row = { id: `t${i}`, agentId: a, name: `big${i}.md`, kind: 'text', size: 500_000, mediaType: 'text/markdown', text: `T${i} ` + 'w'.repeat(100_000), createdAt: Date.now() } as Attachment
    attachments(ctx).put(row)
    refs.push({ id: row.id, name: row.name, kind: 'text', size: row.size })
  }
  const r = await content(ctx, refs, { documents: true })
  const docs = r.native.filter((b) => b.type === 'document')
  const raw = docs.reduce((n, b) => n + Buffer.from((b as { source: { data: string } }).source.data, 'base64').length, 0)
  assert.ok(docs.length >= 1 && raw <= NATIVE_PDF_BYTES)
  const b64 = docs.reduce((n, b) => n + (b as { source: { data: string } }).source.data.length, 0)
  const texts = r.native.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text)
  const chars = texts.reduce((n, t) => n + t.length, 0)
  assert.ok(b64 + chars < 32 * MB, 'under the provider request limit')
  assert.ok(chars < MESSAGE_TEXT_CHARS + 40_000, `inlined ${chars} chars`)
  const note = texts.at(-1)!
  assert.match(note, /attachment_read \{id, from\?, to\?, page\?, sheet\?, query\?\}/)
  assert.match(note, /id t11: "big11\.md" \(text, 488 KB\): not shown here/)
  assert.deepEqual(r.history.map((b) => b.type), r.history.map(() => 'text'))
}))

test('an attachment is said to be missing from the Bot\'s computer only when it is, with the real reason', () => withCtx(async ({ ctx, a, app }) => {
  const send = async (name: string, bytes: Buffer) => {
    const f = new FormData()
    f.set('agentId', a); f.set('file', new File([new Uint8Array(bytes)], name))
    const ref = await (await app.request('/api/attachments', { method: 'POST', headers: A, body: f })).json() as AttachmentRef
    claim(ctx, a, [ref.id], ctx.agents.get(a)!.currentSessionId)
    return ref
  }
  const said = async (ref: AttachmentRef) => JSON.stringify((await content(ctx, [ref], { documents: false })).history)
  const copy = (ref: AttachmentRef) => path.join(ctx.cfg.dataRoot, 'bots', a, 'files', '.attachments', ref.id, ref.name)
  const empty = await send('empty.txt', Buffer.alloc(0))
  assert.match(await said(empty), /in your computer at \/home\/box\/files\/\.attachments\/[^/]+\/empty\.txt/)
  assert.equal(fs.statSync(copy(empty)).size, 0, 'an empty file is there, empty')
  const free = disk.free
  const doc = await send('hello.pdf', hello())
  fs.rmSync(copy(doc))
  disk.free = () => 0
  try { assert.match(await said(doc), /not copied to your computer, whose disk is nearly full/) } finally { disk.free = free }
  fs.rmSync(path.join(blobDir(ctx), attachments(ctx).get(doc.id)!.blobId!)) // the original is gone: the disk has nothing to do with it
  const gone = await said(doc)
  assert.match(gone, /not copied to your computer, the copy failed: tell the owner/)
  assert.doesNotMatch(gone, /disk/)
}))
