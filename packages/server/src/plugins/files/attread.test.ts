import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { mock, test } from 'node:test'
import type { AttachmentRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { commitBlob, stageBuffer, type Staged } from '../../uploads/blobs.js'
import { partialNote, UNPARSED, MB } from '../../uploads/limits.js'
import { pdf, xlsx } from '../../uploads/fixtures/make-fixtures.js'
import { buildSnapshot, buildSystem, cachePrefix } from '../../snapshot.js'
import { attachments, boxPath, claim, content, expire, materialize, type Attachment } from './attach.js'
import { filesDir } from './paths.js'
import { hasAttachments } from './attread.js'
import { IMAGE_NOTE, parts } from '../../providers/wire.js'

const A = { authorization: 'Bearer tok' }
function withCtx(fn: (x: { ctx: Ctx; a: string; app: ReturnType<typeof createApp> }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return fn({ ctx, a: ctx.agents.ensureMain().id, app: createApp(ctx, 'tok') }).finally(cleanup)
}
const upload = async (app: ReturnType<typeof createApp>, a: string, name: string, bytes: Buffer): Promise<AttachmentRef> => {
  const f = new FormData(); f.set('agentId', a); f.set('file', new File([new Uint8Array(bytes)], name))
  const r = await app.request('/api/attachments', { method: 'POST', headers: A, body: f })
  assert.equal(r.status, 200)
  return await r.json() as AttachmentRef
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const read = (ctx: Ctx, a: string, input: Record<string, unknown>, t = turn(), tails: string[] = []) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === 'attachment_read')!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t, signal: new AbortController().signal, tail: (s: string) => tails.push(s) } as never)
const blobs = (ctx: Ctx) => { try { return fs.readdirSync(path.join(ctx.cfg.dataRoot, 'blobs')) } catch { return [] } }

test('attachment_read: offered only once the conversation has sent attachments; the closing note names the tool and ids', () => withCtx(async ({ ctx, a, app }) => {
  const agent = ctx.agents.get(a)!
  assert.equal(hasAttachments(ctx, agent), false)
  const prior = buildSnapshot(ctx, agent, { session: agent.currentSessionId })
  const before = cachePrefix(await buildSystem(ctx, agent, prior), prior.params)
  const ref = await upload(app, a, 'notes.txt', Buffer.from('x'.repeat(70_000)))
  assert.equal(hasAttachments(ctx, agent), false, 'uploaded but not sent yet')
  claim(ctx, a, [ref.id], agent.currentSessionId)
  assert.equal(hasAttachments(ctx, agent), true)
  // Regression: ISSUE-001 — a sent attachment must not move the cached tool prefix
  // Found by /qa on 2026-10-23
  const sent = buildSnapshot(ctx, agent, { session: agent.currentSessionId })
  const sentPrefix = cachePrefix(await buildSystem(ctx, agent, sent), sent.params)
  assert.ok(sent.params.some((t) => (t as { name?: string }).name === 'attachment_read'))
  assert.equal(sentPrefix, before)
  const r = await content(ctx, [ref], { documents: true })
  const note = (r.native.at(-1) as { text: string }).text
  assert.match(note, /attachment_read/)
  assert.ok(note.includes(`id ${ref.id}`))
}))

test('attachment_read: line ranges, search and continuation over a text file too big for its row (streamed from the original)', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const lines = Array.from({ length: 120_000 }, (_, i) => `row ${i + 1} ${i === 99_999 ? 'NEEDLE' : 'filler'}`)
  const ref = await upload(app, a, 'big.txt', Buffer.from(lines.join('\n')))
  assert.ok(attachments(ctx).get(ref.id)!.blobId, 'over 1 MB keeps its original')
  const head = await read(ctx, a, { id: ref.id })
  assert.match(head, /lines 1-\d+; continue with from=\d+/)
  const mid = await read(ctx, a, { id: ref.id, from: 50_000, to: 50_002 })
  assert.match(mid, /lines 50000-50002\n/)
  assert.ok(mid.endsWith('row 50000 filler\nrow 50001 filler\nrow 50002 filler'))
  const hit = await read(ctx, a, { id: ref.id, query: 'needle' })
  assert.match(hit, /1 match\n100000: row 100000 NEEDLE$/)
  assert.match(await read(ctx, a, { id: ref.id, query: 'zzz-none' }), /0 matches\nNo matches\.$/)
  await assert.rejects(read(ctx, a, { id: ref.id, page: 1 }), /only applies to PDFs/)
}))

test('attachment_read: PDF pages, and a sheet\'s rows from a spreadsheet', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const p = await upload(app, a, 'doc.pdf', pdf(['alpha page', 'beta page', 'gamma page']))
  assert.match(await read(ctx, a, { id: p.id, page: 2 }), /--- page 2 ---[\s\S]*beta page/)
  assert.doesNotMatch(await read(ctx, a, { id: p.id, page: 2 }), /alpha|gamma/)
  assert.match(await read(ctx, a, { id: p.id, query: 'gamma' }), /\(page 3\): gamma page/)
  await assert.rejects(read(ctx, a, { id: p.id, page: 9 }), /3 pages/)
  const x = await upload(app, a, 'book.xlsx', xlsx(300))
  const r = await read(ctx, a, { id: x.id, from: 250, to: 252 })
  assert.match(r, /rows 250-252|lines 250-252/)
  assert.match(r, /\nrow 250: /)
  assert.match(await read(ctx, a, { id: x.id }), /200-row preview/)
}))

test('attachment_read: a stored-but-not-parsed original is extracted on demand (worker), with progress, cached and shared', { timeout: 120_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const ref = await upload(app, a, 'huge.pdf', pdf(['first words', 'second words']))
  const row = attachments(ctx).get(ref.id)!
  attachments(ctx).put({ ...row, text: partialNote(UNPARSED) }) // what a >100 MB upload looks like
  const tails: string[] = []
  const [r1, r2] = await Promise.all([read(ctx, a, { id: ref.id, page: 2 }, turn(), tails), read(ctx, a, { id: ref.id, query: 'first' })])
  assert.match(r1, /second words/)
  assert.match(r2, /first words/)
  assert.ok(tails.length > 0 && /Reading "huge\.pdf"/.test(tails[0]!), 'progress was reported')
  assert.ok(fs.existsSync(path.join(ctx.cfg.dataRoot, 'blobfull', `${row.blobId}.txt`)))
  const before = tails.length
  assert.match(await read(ctx, a, { id: ref.id, page: 1 }, turn(), tails), /first words/)
  assert.equal(tails.length, before, 'second read comes from the cache')
  // the cache goes with its blob
  attachments(ctx).del(ref.id); expire(ctx)
  assert.equal(fs.existsSync(path.join(ctx.cfg.dataRoot, 'blobfull', `${row.blobId}.txt`)), false)
}))

test('attachment_read: owner uploads are clean; a sourced attachment taints the turn; another Bot\'s id is refused', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await upload(app, a, 'n.md', Buffer.from('hello there'))
  const clean = turn()
  assert.match(await read(ctx, a, { id: ref.id }, clean), /hello there/)
  assert.equal(clean.tainted, false)
  attachments(ctx).put({ ...attachments(ctx).get(ref.id)!, source: 'gmail' } as Attachment)
  const dirty = turn()
  await read(ctx, a, { id: ref.id }, dirty)
  assert.equal(dirty.tainted, true)
  assert.ok(dirty.sources.has('gmail'))
  attachments(ctx).put({ ...attachments(ctx).get(ref.id)!, agentId: 'someone-else' })
  await assert.rejects(read(ctx, a, { id: ref.id }), /No such attachment/)
}))

test('streaming commit: identical concurrent uploads dedupe to one blob with no temp left; a bad hash is refused before the rename', () => withCtx(async ({ ctx }) => {
  const bytes = Buffer.from('same bytes '.repeat(50_000))
  const root = ctx.cfg.dataRoot
  const staged = await Promise.all(Array.from({ length: 8 }, () => stageBuffer(root, bytes)))
  const ids = await Promise.all(staged.map((s) => commitBlob(root, s)))
  assert.deepEqual([...new Set(ids)], [crypto.createHash('sha256').update(bytes).digest('hex')])
  assert.deepEqual(blobs(ctx), [ids[0]])
  // corrupted on disk after hashing: never filed under a content address
  const bad: Staged = await stageBuffer(root, Buffer.from('original'))
  fs.writeFileSync(bad.path, 'tampered')
  await assert.rejects(commitBlob(root, bad), /did not reach the disk intact/)
  assert.deepEqual(blobs(ctx), [ids[0]])
  // a short write (size differs) is refused the same way
  const short: Staged = await stageBuffer(root, Buffer.from('0123456789'))
  fs.truncateSync(short.path, 4)
  await assert.rejects(commitBlob(root, short), /intact/)
  assert.deepEqual(blobs(ctx), [ids[0]])
}))

test('disk-full check reads free space from the data root volume (fake statfs), not the working directory', () => withCtx(async ({ ctx, a, app }) => {
  const seen: string[] = []
  const m = mock.method(fs, 'statfsSync', ((p: fs.PathLike) => { seen.push(String(p)); return { bavail: 100, bsize: MB } }) as never)
  try {
    const f = new FormData(); f.set('agentId', a); f.set('file', new File(['hi'], 'a.md'))
    const r = await app.request('/api/attachments', { method: 'POST', headers: A, body: f })
    assert.equal(r.status, 507)
    assert.match(((await r.json()) as { error: string }).error, /100 MB free, 500 MB needed/)
    assert.ok(seen.length > 0 && seen.every((p) => p.startsWith(ctx.cfg.dataRoot)), `statfs asked about ${seen.join(', ')}`)
    assert.ok(seen.every((p) => !p.startsWith(process.cwd()) || ctx.cfg.dataRoot.startsWith(process.cwd())))
  } finally { m.mock.restore() }
  assert.deepEqual(blobs(ctx).filter((n) => n.startsWith('.up-')), [])
}))

test('a client that drops mid-upload (through the HTTP route) leaves no temp file and no row', () => withCtx(async ({ ctx, a, app }) => {
  const B = 'bnd'
  let sent = 0
  const body = new Readable({
    read() {
      if (sent === 0) this.push(`--${B}\r\nContent-Disposition: form-data; name="agentId"\r\n\r\n${a}\r\n--${B}\r\nContent-Disposition: form-data; name="file"; filename="x.txt"\r\n\r\n`)
      else if (sent < 4) this.push(Buffer.alloc(MB, 'a'))
      else return void this.destroy(new Error('socket hang up'))
      sent++
    },
  })
  const r = await Promise.resolve(app.request('/api/attachments', { method: 'POST', headers: { ...A, 'content-type': `multipart/form-data; boundary=${B}` }, body: Readable.toWeb(body) as ReadableStream, duplex: 'half' } as RequestInit)).catch(() => undefined)
  assert.ok(!r || r.status >= 400)
  assert.deepEqual(blobs(ctx), [])
  assert.equal(attachments(ctx).list().length, 0)
}))

const readWith = (ctx: Ctx, a: string, input: Record<string, unknown>, shots: { mediaType: string; dataBase64: string }[]) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === 'attachment_read')!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: turn(), signal: new AbortController().signal, tail() {}, attach: (i: never[]) => shots.push(...i) } as never)

test('claim copies the original into the Bot\'s hidden files folder; the header names the box path; the Files list does not show it', () => withCtx(async ({ ctx, a, app }) => {
  const bytes = pdf(['Hello page one', 'Second page text'])
  const ref = await upload(app, a, 'hello.pdf', bytes)
  claim(ctx, a, [ref.id], ctx.agents.get(a)!.currentSessionId)
  const row = attachments(ctx).get(ref.id)!
  const copy = path.join(filesDir(ctx.cfg.dataRoot, { id: a, shared: false }), '.attachments', ref.id, 'hello.pdf')
  assert.deepEqual(fs.readFileSync(copy), bytes)
  assert.equal(boxPath(row), `/home/box/files/.attachments/${ref.id}/hello.pdf`)
  const r = await content(ctx, [ref], { documents: false })
  assert.ok(JSON.stringify(r.history).includes(boxPath(row)))
  assert.ok(!JSON.stringify((await content(ctx, [ref], { documents: false, computer: false })).history).includes('/home/box'), 'computerless Bot sees no box path')
  const del = await app.request(`/api/attachments/${ref.id}`, { method: 'DELETE', headers: A })
  assert.equal(del.status, 400, 'sent: stays')
}))

test('attachment_read is offered from a later session too', () => withCtx(async ({ ctx, a, app }) => {
  const agent = ctx.agents.get(a)!
  const ref = await upload(app, a, 'n.txt', Buffer.from('hi'))
  claim(ctx, a, [ref.id], 'an-older-session')
  assert.equal(hasAttachments(ctx, agent), true)
}))

test('attachment_read image:true shows a PDF page as one PNG; text kinds refuse', () => withCtx(async ({ ctx, a, app }) => {
  const p = await upload(app, a, 'hello.pdf', pdf(['Hello page one', 'Second page text']))
  const t = await upload(app, a, 'n.txt', Buffer.from('hi'))
  claim(ctx, a, [p.id, t.id], ctx.agents.get(a)!.currentSessionId)
  await assert.rejects(readWith(ctx, a, { id: t.id, image: true }, []), /image only applies to PDFs and images/)
  if (process.platform !== 'darwin') return
  const shots: { mediaType: string; dataBase64: string }[] = []
  const out = await readWith(ctx, a, { id: p.id, page: 2, image: true }, shots)
  assert.match(out, /\(pdf, 2 pages\): page 2 as an image/)
  assert.equal(shots.length, 1)
  assert.equal(shots[0]!.mediaType, 'image/png')
  assert.equal(Buffer.from(shots[0]!.dataBase64, 'base64').subarray(1, 4).toString(), 'PNG')
  await readWith(ctx, a, { id: p.id, page: 2, image: true }, shots) // second call comes from the cache
  assert.equal(shots.length, 2)
  await assert.rejects(readWith(ctx, a, { id: p.id, page: 9, image: true }, []), /2 pages/)
}))

test('a scanned PDF block names the real id in its attachment_read hint', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await upload(app, a, 'scan.pdf', pdf([null]))
  const t = JSON.stringify((await content(ctx, [ref], { documents: false })).history)
  assert.match(t, /image: true/)
  assert.ok(t.includes(`{id: \\"${ref.id}\\", page`), t)
  assert.ok(!t.includes('${'))
}))

const FX = new URL('../../uploads/fixtures/', import.meta.url)
const fx = (n: string) => fs.readFileSync(new URL(n, FX))
const GIF = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64')
const WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')

test('images upload as attachments (png, jpeg, gif, webp); one a model cannot be shown is stored and named, never refused or sent', () => withCtx(async ({ ctx, app, a }) => {
  for (const [n, b] of [['receipt.png', fx('receipt.png')], ['photo.jpg', fx('photo.jpg')], ['a.gif', GIF], ['a.webp', WEBP]] as const) {
    const r = await upload(app, a, n, b)
    assert.equal(r.kind, 'image')
  }
  const heavy = Buffer.concat([fx('receipt.png'), Buffer.alloc(5 * MB + 1)])
  const tall = Buffer.from(fx('receipt.png')); tall.writeUInt32BE(9000, 20) // IHDR height
  for (const [n, b] of [['big.png', heavy], ['tall.png', tall]] as const) {
    const ref = await upload(app, a, n, b)
    claim(ctx, a, [ref.id], ctx.agents.get(a)!.currentSessionId)
    const r = await content(ctx, [ref], { documents: true })
    assert.deepEqual(r.native.map((x) => x.type), ['text'], `${n} is not in the request`)
    assert.match(JSON.stringify(r.native[0]), /not shown, it is over 5 MB or 8000 px on a side.*in your computer at/)
    assert.ok(fs.statSync(materialize(ctx, attachments(ctx).get(ref.id)!)!).size === b.length, 'the original is whole in the Bot\'s computer')
    const shots: { mediaType: string; dataBase64: string }[] = []
    assert.match(await readWith(ctx, a, { id: ref.id, image: true }, shots), /more than a model can be shown/)
    assert.equal(shots.length, 0)
  }
}))

test('more pictures than one request takes: 20 are shown, the rest are stored and named', () => withCtx(async ({ ctx, app, a }) => {
  const refs = []
  for (let i = 0; i < 23; i++) refs.push(await upload(app, a, `p${i}.png`, fx('receipt.png')))
  claim(ctx, a, refs.map((r) => r.id), ctx.agents.get(a)!.currentSessionId)
  const r = await content(ctx, refs, { documents: true })
  assert.equal(r.native.filter((x) => x.type === 'image').length, 20)
  const last = JSON.stringify(r.native.at(-1))
  for (const x of refs.slice(20)) assert.ok(last.includes(x.id), 'named, with its id')
  assert.match(last, /not shown here \(one message shows up to 20 pictures/)
  assert.equal(JSON.stringify(r.history.at(-1)), last, 'later turns still know about them')
}))

test('an image attachment is a vision block this turn, a text line in history; non-vision models get IMAGE_NOTE', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await upload(app, a, 'receipt.png', fx('receipt.png'))
  const r = await content(ctx, [ref], { documents: true })
  const img = r.native.find((b) => b.type === 'image') as { source: { media_type: string; data: string } } | undefined
  assert.equal(img?.source.media_type, 'image/png')
  assert.equal(Buffer.from(img!.source.data, 'base64').length, fx('receipt.png').length)
  assert.ok(!r.history.some((b) => b.type === 'image'))
  assert.match(JSON.stringify(r.history), new RegExp(`image attachment receipt\\.png id=${ref.id}: use attachment_read`))
  assert.ok(parts({ role: 'user', content: r.native }, false).some((p) => p.k === 'text' && p.text === IMAGE_NOTE))
  assert.ok(parts({ role: 'user', content: r.native }, true).some((p) => p.k === 'image'))
}))

test('attachment_read image:true shows gif/webp/jpeg originals', () => withCtx(async ({ ctx, a, app }) => {
  const refs = [await upload(app, a, 'a.gif', GIF), await upload(app, a, 'a.webp', WEBP), await upload(app, a, 'photo.jpg', fx('photo.jpg'))]
  claim(ctx, a, refs.map((x) => x.id), ctx.agents.get(a)!.currentSessionId)
  const types: string[] = []
  for (const x of refs) { const shots: { mediaType: string; dataBase64: string }[] = []; await readWith(ctx, a, { id: x.id, image: true }, shots); types.push(shots[0]!.mediaType) }
  assert.deepEqual(types, ['image/gif', 'image/webp', 'image/jpeg'])
}))

test('attachment_read pages "a-b" renders up to 4 page images; bad ranges are refused', () => withCtx(async ({ ctx, a, app }) => {
  const p = await upload(app, a, 'six.pdf', pdf(['1', '2', '3', '4', '5', '6']))
  claim(ctx, a, [p.id], ctx.agents.get(a)!.currentSessionId)
  await assert.rejects(readWith(ctx, a, { id: p.id, image: true, pages: 'x' }, []), /pages looks like/)
  await assert.rejects(readWith(ctx, a, { id: p.id, image: true, pages: '9-10' }, []), /6 pages/)
  if (process.platform !== 'darwin') { await assert.rejects(readWith(ctx, a, { id: p.id, image: true, pages: '1-2' }, []), /needs macOS.*text/); return }
  const shots: { mediaType: string; dataBase64: string }[] = []
  assert.match(await readWith(ctx, a, { id: p.id, image: true, pages: '2-3' }, shots), /pages 2-3 as images/)
  assert.equal(shots.length, 2)
  shots.length = 0
  const out = await readWith(ctx, a, { id: p.id, image: true, pages: '1-6' }, shots)
  assert.equal(shots.length, 4)
  assert.match(out, /at most 4 pages per call; continue with pages "5-6"/)
}))
