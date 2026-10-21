import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { AttachmentRef, BotFile } from '@grokbot/protocol'
import { loadConfig } from '../../config.js'
import { createCtx, type Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx, text } from '../../testutil.js'
import { csv, docx, hello, pdf, png, xlsx, zip } from '../../uploads/fixtures/make-fixtures.js'
import { attachments, content, expire, claim, type Attachment } from './attach.js'
import { caps, diskFiles } from './disk.js'
caps.files = 50 // these tests exercise the cap; the real one is 500

const A = { authorization: 'Bearer tok' }
const J = { ...A, 'content-type': 'application/json' }
type App = ReturnType<typeof createApp>
function withCtx(fn: (x: { ctx: Ctx; a: string; app: App; claude: FakeClaude }) => Promise<void>, script: ConstructorParameters<typeof FakeClaude>[0] = []): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  return fn({ ctx, a: ctx.agents.ensureMain().id, app: createApp(ctx, 'tok'), claude }).finally(cleanup)
}
const form = (agentId: string | undefined, name: string, bytes: Buffer, field = 'file') => {
  const f = new FormData()
  if (agentId !== undefined) f.set('agentId', agentId)
  f.set(field, new File([new Uint8Array(bytes)], name))
  return { method: 'POST', headers: A, body: f }
}
const up = (app: App, a: string, name: string, bytes: Buffer, p = '/api/files/upload') => app.request(p, form(a, name, bytes))
const err = async (r: Response) => ((await r.json()) as { error: string }).error
const blobs = (ctx: Ctx) => { try { return fs.readdirSync(path.join(ctx.cfg.dataRoot, 'blobs')) } catch { return [] } }

test('multipart: missing file, file as a string, no agentId, JSON body, two files', () => withCtx(async ({ a, app }) => {
  const nofile = new FormData(); nofile.set('agentId', a)
  const r1 = await app.request('/api/files/upload', { method: 'POST', headers: A, body: nofile })
  assert.equal(r1.status, 400); assert.match(await err(r1), /No file/)
  const str = new FormData(); str.set('agentId', a); str.set('file', 'not a file')
  assert.equal((await app.request('/api/files/upload', { method: 'POST', headers: A, body: str })).status, 400)
  assert.equal((await app.request('/api/files/upload', form(undefined, 'x.md', Buffer.from('x')))).status, 404)
  assert.equal((await app.request('/api/files/upload', { method: 'POST', headers: J, body: JSON.stringify({ agentId: a }) })).status, 404)
  const two = new FormData(); two.set('agentId', a); two.append('file', new File(['a'], 'a.md')); two.append('file', new File(['b'], 'b.md'))
  assert.equal((await app.request('/api/attachments', { method: 'POST', headers: A, body: two })).status, 200) // last one wins; never a crash
  assert.equal((await app.request('/api/attachments', form(a, 'x.md', Buffer.from('x'), 'upload'))).status, 400)
}))

test('security: html/svg/exe uploads and double extensions are refused; traversal names are flattened', () => withCtx(async ({ ctx, a, app }) => {
  for (const n of ['x.html', 'x.svg', 'x.exe', 'x.sh', 'x.pdf.exe']) assert.equal((await up(app, a, n, Buffer.from('<svg onload=alert(1)>'))).status, 400, n)
  const f = await (await up(app, a, '../../etc/evil.md', Buffer.from('hi'))).json() as BotFile
  assert.equal(f.name, 'evil.md')
  const p = await (await up(app, a, '..\\..\\x\\deep.pdf', hello())).json() as BotFile
  assert.equal(p.name, 'deep.pdf')
  assert.equal(diskFiles(ctx).list(a).some((x) => x.name.includes('/') || x.name.includes('\\')), false)
}))

test('security: blob route rejects non-hex and traversal ids; headers hold for every kind; hostile ?name= cannot split headers', () => withCtx(async ({ ctx, a, app }) => {
  const f = await (await up(app, a, 'book.xlsx', xlsx(3))).json() as BotFile
  for (const id of ['..%2F..%2Fserver.json', 'A'.repeat(64), '%00', 'x', 'a'.repeat(63)]) assert.equal((await app.request(`/api/blobs/${id}`, { headers: A })).status, 404, id)
  assert.equal((await app.request(`/api/blobs/${f.blobId}`)).status, 401)
  const r = await app.request(`/api/blobs/${f.blobId}?name=${encodeURIComponent('a\r\nSet-Cookie: x=1.xlsx')}`, { headers: A })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('set-cookie'), null)
  assert.doesNotMatch(r.headers.get('content-disposition')!, /[\r\n]/)
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('content-security-policy'), 'sandbox')
  assert.equal(r.headers.get('content-type'), 'application/octet-stream') // only PDFs and plain images render inline
  assert.match(r.headers.get('content-disposition')!, /^attachment;/)
  const img = await (await up(app, a, 'p.png', png())).json() as BotFile
  assert.equal((await app.request(`/api/blobs/${img.blobId}`, { headers: A })).headers.get('content-type'), 'image/png')
  assert.equal(blobs(ctx).length, 2)
}))

test('hostile archives and corrupt files get a 400 message, and leave no row and no blob', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => { // heavy fixtures: the default timeout flaked under load
  const many = zip(Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [i === 0 ? 'word/document.xml' : `f${i}.xml`, 'x'])))
  const cases: [string, Buffer, RegExp][] = [
    ['many.docx', many, /too many files/],
    ['bomb.docx', zip({ 'word/document.xml': '<w:document/>' }, 150 * 1048576), /too large when unpacked/],
    ['enc.pdf', pdf(['secret'], true), /password-protected/],
    ['broken.pdf', Buffer.from('%PDF-1.4\n1 0 obj\ngarbage\n'), /Couldn't read that PDF/],
    ['broken.docx', zip({ 'word/document.xml': '<<<' }), /Couldn't read that DOCX/],
    ['fake.xlsx', png(), /isn't a real xlsx/],
  ]
  for (const [n, b, re] of cases) {
    const r = await up(app, a, n, b)
    assert.equal(r.status, 400, n)
    assert.match(await err(r), re, n)
    assert.equal((await up(app, a, n, b, '/api/attachments')).status, 400, `${n} as attachment`)
  }
  assert.equal(diskFiles(ctx).list(a).length, 0)
  assert.equal(attachments(ctx).list(a).length, 0)
  assert.deepEqual(blobs(ctx), [])
}))

test('a scanned pdf uploads with no text and says so in the attachment block', () => withCtx(async ({ ctx, a, app }) => {
  const f = await (await up(app, a, 'scan.pdf', pdf([null]))).json() as BotFile
  assert.equal(f.pages, 1)
  assert.equal(diskFiles(ctx).get(f.id)!.text, '')
  const ref = await (await up(app, a, 'scan.pdf', pdf([null]), '/api/attachments')).json() as AttachmentRef
  const r = await content(ctx, [ref], { documents: false })
  assert.match(JSON.stringify(r.history), /no extractable text/)
  assert.deepEqual(r.history, r.native)
}))

test('concurrent uploads are serialized: same name ends as one row, different names all land, no orphan blobs', () => withCtx(async ({ ctx, a, app }) => {
  const same = await Promise.all(Array.from({ length: 6 }, (_, i) => up(app, a, 'same.pdf', pdf([`version ${i}`]))))
  assert.deepEqual(same.map((r) => r.status), Array(6).fill(200))
  const rows = diskFiles(ctx).list(a).filter((f) => f.name === 'same.pdf')
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.version, 6)
  assert.equal(blobs(ctx).length, 1)
  assert.equal(blobs(ctx)[0], rows[0]!.blobId)
  const diff = await Promise.all(Array.from({ length: 8 }, (_, i) => up(app, a, `d${i}.docx`, docx(), i % 2 ? '/api/attachments' : '/api/files/upload')))
  assert.deepEqual(diff.map((r) => r.status), Array(8).fill(200))
  assert.equal(blobs(ctx).length, 2) // docx is content-addressed: eight uploads, one blob
}))

test('concurrent uploads cannot race past the Bot budget', () => withCtx(async ({ ctx, a, app }) => {
  attachments(ctx).put({ id: 'big', agentId: a, blobId: 'f'.repeat(64), name: 'big.pdf', kind: 'pdf', size: 199 * 1048576, mediaType: 'application/pdf', text: '', createdAt: Date.now() } as Attachment)
  const big = (i: number) => pdf([`p${i} ${'x'.repeat(600_000)}`])
  const rs = await Promise.all([0, 1, 2].map((i) => up(app, a, `n${i}.pdf`, big(i), '/api/attachments')))
  const ok = rs.filter((r) => r.status === 200).length
  assert.ok(ok <= 1, `budget allowed ${ok} uploads of ~600 KB over a 1 MB headroom`)
  assert.ok(rs.some((r) => r.status === 413))
}))

test('hitting the 50-file cap with a binary upload leaves nothing behind', () => withCtx(async ({ ctx, a, app }) => {
  for (let i = 0; i < 50; i++) assert.equal((await up(app, a, `f${i}.md`, Buffer.from('t'))).status, 200)
  const r = await up(app, a, 'one-too-many.pdf', hello())
  assert.equal(r.status, 400)
  assert.match(await err(r), /At most 50 files/)
  assert.deepEqual(blobs(ctx), [])
  assert.equal((await up(app, a, 'f0.md', Buffer.from('replaced'))).status, 200) // replacing by name is still allowed
}))

test('csv: over 1 MB is refused with a clear message (the text lives in the row); just under it grids whole', () => withCtx(async ({ a, app }) => {
  const line = (i: number) => `${i},name${i},xxxxxxxxxx`
  const big = Buffer.from(Array.from({ length: 60_000 }, (_, i) => line(i)).join('\n'))
  for (const p of ['/api/files/upload', '/api/attachments']) {
    const r = await up(app, a, 'big.csv', big, p)
    assert.equal(r.status, 400)
    assert.match(await err(r), /CSV is too large; max 1 MB/)
  }
  const ok = Buffer.from(Array.from({ length: 30_000 }, (_, i) => line(i)).join('\n'))
  assert.ok(ok.length < 1048576)
  const f = await (await up(app, a, 'ok.csv', ok)).json() as BotFile
  const g = await (await app.request(`/api/files/${f.id}/grid`, { headers: A })).json() as { rows: string[][] }
  assert.equal(g.rows.length, 30_000)
  assert.ok(g.rows.every((x) => x.length === 3))
}))

test('re-upload of a text file is a new version; a binary file with the same name as a text one replaces it', () => withCtx(async ({ ctx, a, app }) => {
  await up(app, a, 'n.md', Buffer.from('v1'))
  const v2 = await (await up(app, a, 'n.md', Buffer.from('v2'))).json() as BotFile
  assert.equal(v2.version, 2)
  assert.equal(diskFiles(ctx).versions.list(v2.id).length, 2)
  assert.equal((await up(app, a, 'n.pdf', hello())).status, 200)
  const names = diskFiles(ctx).list(a).map((f) => f.name).sort()
  assert.deepEqual(names, ['n.md', 'n.pdf'])
}))

test('legacy data dir: old rows (no size, blobId or mediaType) list, read, save, grid and survive start and a sweep', async () => {
  const claude = new FakeClaude([])
  const { ctx: first, root, cleanup } = makeCtx(claude)
  const a = first.agents.ensureMain().id
  const now = Date.now()
  const old = (id: string, name: string, kind: BotFile['kind'], t: string) => first.store<BotFile>('files').put({ id, agentId: a, name, kind, version: 1, text: t, createdAt: now, updatedAt: now })
  old('o1', 'notes.md', 'md', 'old notes'); old('o2', 'table.csv', 'csv', 'a,b\n1,2\n')
  first.store('file_versions').put({ id: 'ov', fileId: 'o1', version: 1, text: 'old notes', author: 'owner', createdAt: now } as never)
  fs.mkdirSync(path.join(root, 'blobs'), { recursive: true })
  const stray = path.join(root, 'blobs', 'a'.repeat(64))
  fs.writeFileSync(stray, 'orphan')
  first.plugins.stop(); first.scheduler.stop(); first.db.close()

  const ctx = createCtx({ claude, box: new FakeBox(), cfg: loadConfig({}, root) })
  try {
    ctx.loop.batchMs = 0
    await ctx.plugins.get('files')!.migrate!(ctx) // the boot migration moves the old rows to folders
    ctx.plugins.start()
    const app = createApp(ctx, 'tok')
    const list = await (await app.request(`/api/files?agentId=${a}`, { headers: A })).json() as Array<{ id: string; size: number }>
    assert.deepEqual(list.map((f) => [f.id, f.size]).sort(), [['o1', 9], ['o2', 8]])
    assert.equal((await app.request('/api/files/o1/blob', { headers: A })).status, 404)
    const g = await (await app.request('/api/files/o2/grid', { headers: A })).json() as { rows: string[][] }
    assert.deepEqual(g.rows, [['a', 'b'], ['1', '2']])
    assert.equal((await app.request('/api/files/o1', { method: 'PUT', headers: J, body: JSON.stringify({ baseVersion: 1, text: 'edited' }) })).status, 200)
    assert.equal(fs.existsSync(stray), false, 'start sweeps an orphan blob')
    const f = await (await up(app, a, 'new.pdf', hello())).json() as BotFile
    ctx.plugins.stop()
    ctx.plugins.start() // restart: nothing referenced is deleted
    expire(ctx)
    assert.deepEqual(blobs(ctx), [f.blobId])
  } finally {
    ctx.plugins.stop(); ctx.scheduler.stop(); ctx.db.close(); fs.rmSync(root, { recursive: true, force: true }); void cleanup
  }
})

test('attachments: gone row and gone blob degrade to text notes; huge text is cut with a pointer; hook output is stable', () => withCtx(async ({ ctx, a, app }) => {
  const ghost = await content(ctx, [{ id: 'nope', name: 'x.pdf', kind: 'pdf', size: 1 }], { documents: true })
  assert.match(JSON.stringify(ghost.native), /no longer available/)
  const ref = await (await up(app, a, 'hello.pdf', hello(), '/api/attachments')).json() as AttachmentRef
  fs.rmSync(path.join(ctx.cfg.dataRoot, 'blobs'), { recursive: true })
  const r = await content(ctx, [ref], { documents: true })
  assert.equal(JSON.stringify(r.native).includes('"document"'), false)
  assert.match(JSON.stringify(r.native), /Hello page one/)
  const big = await (await up(app, a, 'big.md', Buffer.from('word '.repeat(30_000)), '/api/attachments')).json() as AttachmentRef
  const b = await content(ctx, [big], { documents: true })
  const t = (b.native[0] as { text: string }).text
  assert.ok(t.length < 61_000)
  assert.match(t, /more characters; save it to Files to read the rest with file_read/)
}))

test('claim: duplicates collapse, a bad id marks nothing, 11 ids refused', () => withCtx(async ({ ctx, a, app }) => {
  const ids = await Promise.all([0, 1].map(async (i) => ((await (await up(app, a, `c${i}.md`, Buffer.from(`${i}`), '/api/attachments')).json()) as AttachmentRef).id))
  assert.throws(() => claim(ctx, a, [ids[0]!, 'bogus'], 's'), /Unknown attachment/)
  assert.equal(attachments(ctx).get(ids[0]!)!.sentAt, undefined)
  assert.equal(claim(ctx, a, [ids[0]!, ids[0]!, ids[1]!], 's').length, 2)
  assert.throws(() => claim(ctx, a, ids, 's'), /already sent/)
  assert.throws(() => claim(ctx, a, Array.from({ length: 11 }, (_, i) => `x${i}`), 's'), /At most 10/)
}))

test('a send with attachments but a failing turn still records the chips on the user message', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await (await up(app, a, 'memo.docx', docx(), '/api/attachments')).json() as AttachmentRef
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'read it', attachments: [ref.id] })
  await ctx.loop.idle(a)
  const e = ctx.tx.page(a).find((x) => x.body.kind === 'user_message')!.body
  assert.deepEqual(e.kind === 'user_message' && e.attachments, [ref])
}, [[text('done')]]))

test('deleting a Bot removes its attachments and blobs but not another Bot sharing identical bytes', () => withCtx(async ({ ctx, a, app }) => {
  const b = ctx.agents.create({ name: 'B' }).id
  await up(app, a, 'hello.pdf', hello(), '/api/attachments')
  await up(app, b, 'hello.pdf', hello())
  assert.equal(blobs(ctx).length, 1)
  ctx.plugins.get('files')!.onAgentDelete!(ctx, a)
  assert.equal(attachments(ctx).list(a).length, 0)
  assert.equal(blobs(ctx).length, 1, 'b still references it')
  ctx.plugins.get('files')!.onAgentDelete!(ctx, b)
  assert.deepEqual(blobs(ctx), [])
}))

test('grid route: unknown ids, non-sheet kinds, a deleted original, a bad sheet name', () => withCtx(async ({ ctx, a, app }) => {
  assert.equal((await app.request('/api/files/nope/grid', { headers: A })).status, 404)
  assert.equal((await app.request('/api/attachments/nope/grid', { headers: A })).status, 404)
  const m = await (await up(app, a, 'n.md', Buffer.from('x'))).json() as BotFile
  assert.equal((await app.request(`/api/files/${m.id}/grid`, { headers: A })).status, 400)
  const f = await (await up(app, a, 'book.xlsx', xlsx(5))).json() as BotFile
  const g = await (await app.request(`/api/files/${f.id}/grid?sheet=${encodeURIComponent('Nope & more')}`, { headers: A })).json() as { rows: string[][]; sheets: string[] }
  assert.deepEqual(g.rows[0], ['id', 'name'])
  fs.rmSync(path.join(ctx.cfg.dataRoot, 'blobs'), { recursive: true })
  assert.equal((await app.request(`/api/files/${f.id}/grid`, { headers: A })).status, 404)
  const c = await (await up(app, a, 'c.csv', csv(), '/api/attachments')).json() as AttachmentRef
  assert.equal((await app.request(`/api/attachments/${c.id}/grid`, { headers: A })).status, 200)
}))

test('native PDFs together stay under the request cap (base64 adds a third); the rest go as text', () => withCtx(async ({ ctx, a, app }) => {
  const refs: AttachmentRef[] = []
  for (const n of ['a', 'b']) refs.push(await (await up(app, a, `${n}.pdf`, pdf([`text ${n}`]), '/api/attachments')).json() as AttachmentRef)
  for (const r of refs) attachments(ctx).put({ ...attachments(ctx).get(r.id)!, size: 12 * 1_048_576 }) // pretend each is 12 MB: 24 MB > 20 MB
  const r = await content(ctx, refs, { documents: true })
  assert.deepEqual(r.native.map((b) => b.type), ['document', 'text'])
  assert.match(JSON.stringify(r.native[1]), /too large to send whole/)
  assert.match(JSON.stringify(r.native[1]), /text b/)
}))

test('a scanned pdf tells a text-only model why there is nothing to read', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await (await up(app, a, 'scan.pdf', pdf([null]), '/api/attachments')).json() as AttachmentRef
  assert.match(JSON.stringify((await content(ctx, [ref], { documents: false })).native), /looks scanned/)
}))
