import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { readBlob } from '../../uploads/blobs.js'
import { docx, pptx, xlsx, zip } from '../../uploads/fixtures/make-fixtures.js'
import { sweep } from './attach.js'
import { createPdfConverter, findSoffice, type Runner } from './officepdf.js'
import { takeOwnerEdits } from './tools.js'

const A = { authorization: 'Bearer tok' }
type App = ReturnType<typeof createApp>
const up = async (app: App, a: string, name: string, bytes: Buffer) => {
  const f = new FormData()
  f.set('agentId', a)
  f.set('file', new File([new Uint8Array(bytes)], name))
  const r = await app.request('/api/files/upload', { method: 'POST', headers: A, body: f })
  assert.equal(r.status, 200)
  return (await r.json()) as BotFile
}
const put = (app: App, id: string, base: number, bytes: Buffer) => app.request(`/api/files/${id}/office?baseVersion=${base}`, { method: 'PUT', headers: { ...A, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) })
const blob = async (app: App, id: string) => {
  let r = await app.request(`/api/files/${id}/blob`, { headers: A })
  if (r.status === 302) r = await app.request(r.headers.get('location')!, { headers: A })
  return Buffer.from(await r.arrayBuffer())
}

test('an Office save is a new version; v1 stays restorable and its blob survives a sweep', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const v1 = xlsx(5), v2 = xlsx(8)
    const f = await up(app, a, 'book.xlsx', v1)
    const r = await put(app, f.id, f.version, v2)
    assert.equal(r.status, 200)
    const n = (await r.json()) as BotFile
    assert.equal(n.version, f.version + 1)
    assert.notEqual(n.blobId, f.blobId)
    assert.ok((await blob(app, f.id)).equals(v2))
    const vs = (await (await app.request(`/api/files/${f.id}/versions`, { headers: A })).json()) as { version: number; label?: string }[]
    assert.deepEqual(vs.map((v) => v.version).sort(), [f.version, n.version])
    sweep(ctx)
    assert.ok(readBlob(ctx.cfg.dataRoot, f.blobId!), 'history keeps the old blob')
    const rr = await app.request(`/api/files/${f.id}/restore`, { method: 'POST', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ version: f.version }) })
    assert.equal(rr.status, 200)
    const back = (await rr.json()) as BotFile
    assert.equal(back.version, n.version + 1)
    assert.equal(back.blobId, f.blobId)
    assert.ok((await blob(app, f.id)).equals(v1), 'restore returns the original bytes')
    assert.ok(readBlob(ctx.cfg.dataRoot, n.blobId!), 'the edited version is still kept too')
  } finally { cleanup() }
})

test('Bots are told the owner edited it (fresh read), stale base is 409, wrong kind and non-zip are refused', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const f = await up(app, a, 'memo.docx', docx())
    assert.equal((await put(app, f.id, 99, docx())).status, 409)
    assert.equal((await put(app, f.id, f.version, Buffer.from('not a zip at all, just text'))).status, 400)
    assert.equal((await put(app, f.id, f.version, pptx())).status, 400, 'a pptx is not a docx')
    assert.equal((await put(app, f.id, f.version, zip({ 'a.txt': 'hi' }))).status, 400)
    assert.equal(takeOwnerEdits(ctx, a), undefined, 'refused saves leave no note')
    const edited = docx({ 'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Edited text here</w:t></w:r></w:p></w:body></w:document>' })
    const ok = await put(app, f.id, f.version, edited)
    assert.equal(ok.status, 200)
    assert.match(takeOwnerEdits(ctx, a) ?? '', /memo\.docx.*v2/)
    const g = (await (await app.request(`/api/files/${f.id}`, { headers: A })).json()) as BotFile
    assert.match(g.text, /Edited text here/, 'extracted text is the new one')
    assert.equal((await put(app, f.id, f.version, edited)).status, 409, 'the base moved on')
    assert.equal((await put(app, 'nope', 1, edited)).status, 404)
  } finally { cleanup() }
})

test('a duplicate starts with no history; the original keeps its own', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const f = await up(app, a, 'deck.pptx', pptx())
    await put(app, f.id, f.version, pptx())
    const d = (await (await app.request(`/api/files/${f.id}/duplicate`, { method: 'POST', headers: A })).json()) as BotFile
    const vs = (await (await app.request(`/api/files/${d.id}/versions`, { headers: A })).json()) as unknown[]
    assert.equal(vs.length, 0)
    const ov = (await (await app.request(`/api/files/${f.id}/versions`, { headers: A })).json()) as unknown[]
    assert.equal(ov.length, 2)
  } finally { cleanup() }
})

test('soffice routes: info matches the machine; pdf is 501 without it, a PDF with it', { timeout: 120_000 }, async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const saved = process.env.PATH
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const f = await up(app, a, 'memo.docx', docx())
    const info = (await (await app.request('/api/office/info', { headers: A })).json()) as { soffice: boolean }
    assert.equal(info.soffice, !!findSoffice())
    const r = await app.request(`/api/files/${f.id}/pdf`, { headers: A })
    if (!info.soffice) { assert.equal(r.status, 501); return }
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-type'), 'application/pdf')
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString(), '%PDF')
    const again = await app.request(`/api/files/${f.id}/pdf`, { headers: A })
    assert.equal(again.status, 200) // from the cache
    assert.equal((await app.request('/api/files/none/pdf', { headers: A })).status, 404)
  } finally { process.env.PATH = saved; cleanup() }
})

test('converter: scrubbed env, own temp dir removed, serialized, cached, LRU-capped, timeout surfaces', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-pdftest-'))
  try {
    const seen: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []
    let running = 0, peak = 0
    const runner: Runner = async (_b, args, o) => {
      seen.push({ args, env: o.env, cwd: o.cwd })
      running++; peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 20))
      fs.writeFileSync(path.join(args[args.indexOf('--outdir') + 1]!, 'in.pdf'), Buffer.alloc(100, 1))
      running--
    }
    process.env.SECRET_TOKEN = 'shh'
    const c = createPdfConverter({ dir, soffice: () => '/bin/fake', runner, cap: 250 })
    await Promise.all(['a', 'b', 'c'].map((id) => c.convert(id, 'x.docx', Buffer.from('zip'))))
    assert.equal(peak, 1)
    assert.equal(seen.length, 3)
    assert.deepEqual(Object.keys(seen[0]!.env).sort(), ['HOME', 'LANG', 'PATH'])
    assert.ok(!fs.existsSync(seen[0]!.cwd), 'temp dir removed')
    assert.ok(seen[0]!.args.includes('--headless') && seen[0]!.args.some((x) => x.startsWith('-env:UserInstallation=')))
    await c.convert('c', 'x.docx', Buffer.from('zip'))
    assert.equal(seen.length, 3, 'cache hit')
    assert.ok(fs.readdirSync(dir).filter((n) => n.endsWith('.pdf')).length <= 2, 'LRU cap trimmed')
    const slow = createPdfConverter({ dir, soffice: () => '/bin/fake', runner: async () => { throw new Error('Converting that file took too long') } })
    await assert.rejects(slow.convert('z', 'x.docx', Buffer.from('zip')), /too long/)
    const none = createPdfConverter({ dir, soffice: () => null })
    await assert.rejects(none.convert('q', 'x.docx', Buffer.from('zip')), /not installed/)
    assert.ok(!fs.readdirSync(os.tmpdir()).some((n) => n.startsWith('bh-office-')), 'no temp dirs left behind')
  } finally { delete process.env.SECRET_TOKEN; fs.rmSync(dir, { recursive: true, force: true }) }
})

test('a save past the limit is refused in plain words, stops there when its length is not told, and leaves nothing behind', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok'), blobs = path.join(ctx.cfg.dataRoot, 'blobs')
    const f = await up(app, a, 'book.xlsx', xlsx(5)), before = fs.readdirSync(blobs).sort()
    const MB = 1_048_576, chunk = new Uint8Array(MB)
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({ pull(c) { if (sent >= 400 * MB) c.close(); else { sent += MB; c.enqueue(chunk) } } }, { highWaterMark: 0 })
    const r = await app.request(`/api/files/${f.id}/office?baseVersion=${f.version}`, { method: 'PUT', headers: A, body: endless, duplex: 'half' } as RequestInit)
    assert.equal(r.status, 413)
    assert.match((await r.json() as { error: string }).error, /over 100 MB cannot be saved from here\. Nothing was changed/)
    assert.ok(sent <= 110 * MB, `stopped at the limit, not at the end (${sent / MB} MB read)`)
    const claimed = await app.request(`/api/files/${f.id}/office?baseVersion=${f.version}`, { method: 'PUT', headers: { ...A, 'content-length': String(101 * MB) }, body: 'x' })
    assert.equal(claimed.status, 413)
    assert.deepEqual(fs.readdirSync(blobs).sort(), before)
  } finally { cleanup() }
})
