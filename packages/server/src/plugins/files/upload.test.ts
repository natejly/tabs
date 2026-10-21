import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { AttachmentRef, BotFile } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { parts } from '../../providers/wire.js'
import { csv, docx, hello, pdf, png, xlsx } from '../../uploads/fixtures/make-fixtures.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { attachments, expire, usedBytes, type Attachment } from './attach.js'
import { caps, diskFiles } from './disk.js'
caps.files = 50 // these tests exercise the cap; the real one is 500

const A = { authorization: 'Bearer tok' }
function withCtx(fn: (x: { ctx: Ctx; a: string; app: ReturnType<typeof createApp>; claude: FakeClaude }) => Promise<void>, script: ConstructorParameters<typeof FakeClaude>[0] = []): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  return fn({ ctx, a: ctx.agents.ensureMain().id, app: createApp(ctx, 'tok'), claude }).finally(cleanup)
}
const form = (agentId: string, name: string, bytes: Buffer) => {
  const f = new FormData()
  f.set('agentId', agentId)
  f.set('file', new File([new Uint8Array(bytes)], name))
  return { method: 'POST', headers: A, body: f }
}
const up = (app: ReturnType<typeof createApp>, a: string, name: string, bytes: Buffer, path = '/api/files/upload') => app.request(path, form(a, name, bytes))
const blobs = (ctx: Ctx) => { try { return fs.readdirSync(path.join(ctx.cfg.dataRoot, 'blobs')) } catch { return [] } }
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, t = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t } as never)

test('multipart: auth, normal upload, bad types, fakes and size cap', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => { // heavy fixtures: the default timeout flaked under load
  assert.equal((await app.request('/api/files/upload', { ...form(a, 'x.md', Buffer.from('hi')), headers: {} })).status, 401)
  const r = await up(app, a, 'hello.pdf', hello())
  assert.equal(r.status, 200)
  const f = await r.json() as BotFile
  assert.equal(f.kind, 'pdf')
  assert.equal(f.pages, 2)
  assert.equal('text' in f, false)
  assert.match(((await diskFiles(ctx).get(f.id))!).text, /Hello page one/)
  const bad = await up(app, a, 'deck.pptx', Buffer.from('x'))
  assert.equal(bad.status, 400)
  assert.match(((await bad.json()) as { error: string }).error, /PDF, DOCX, XLSX/)
  const fake = await up(app, a, 'fake.pdf', png())
  assert.match(((await fake.json()) as { error: string }).error, /That file isn't a real pdf/)
  assert.equal((await up(app, a, 'x.md', Buffer.from('x'), '/api/files/upload')).status, 200)
  const huge = new Uint8Array(41 * 1048576)
  const big = await app.request('/api/files/upload', { method: 'POST', headers: { ...A, 'content-length': String(huge.length) }, body: huge })
  assert.equal(big.status, 413)
  assert.equal((await up(app, 'nope', 'x.md', Buffer.from('x'))).status, 404)
}))

test('binary files: listed with kind, read by line, read-only, no versions, count toward the 50 cap', () => withCtx(async ({ ctx, a, app }) => {
  const f = await (await up(app, a, 'book.xlsx', xlsx(5))).json() as BotFile
  assert.deepEqual(f.sheets, ['Data', 'Calc'])
  assert.match(await call(ctx, a, 'file_list', {}), new RegExp(`${f.id} · book\\.xlsx · [\\d.]+ KB · v1 · xlsx, sheets: Data, Calc`))
  assert.match(await call(ctx, a, 'file_read', { id: f.id }), /^version 1\n## Data/)
  assert.match(await call(ctx, a, 'file_read', { id: f.id, from: 1, to: 1 }), /^version 1 \(lines 1-1 of \d+\)\n## Data$/)
  await assert.rejects(call(ctx, a, 'file_edit', { id: f.id, baseVersion: 1, ops: [{ op: 'rename', name: 'x.md' }] }), /Binary files are read-only; create a text file instead\./)
  assert.equal((await app.request(`/api/files/${f.id}`, { method: 'PUT', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ baseVersion: 1, text: 'x' }) })).status, 400)
  assert.equal(diskFiles(ctx).versions.list(f.id).length, 0)
  for (let i = 0; i < 49; i++) assert.equal((await up(app, a, `f${i}.md`, Buffer.from('t'))).status, 200)
  const over = await up(app, a, 'one-more.pdf', hello())
  assert.equal(over.status, 400)
  assert.match(((await over.json()) as { error: string }).error, /At most 50 files/)
}))

test('docx and image uploads; the pdf text is found in the Bot context; images are not inlined', () => withCtx(async ({ ctx, a, app }) => {
  const d = await (await up(app, a, 'memo.docx', docx())).json() as BotFile
  assert.equal(d.kind, 'docx')
  await up(app, a, 'pixel.png', png())
  await up(app, a, 'hello.pdf', hello())
  const sys = (await import('../../snapshot.js'))
  const ag = ctx.agents.get(a)!
  const txt = (await sys.buildSystem(ctx, ag, sys.buildSnapshot(ctx, ag))).map((b) => b.text).join('\n')
  assert.match(txt, /=== hello\.pdf/)
  assert.match(txt, /Revenue grew steadily/)
  assert.doesNotMatch(txt, /=== pixel\.png/)
  assert.match(txt, /pixel\.png.*\(not inlined\)/)
}))

test('re-upload replaces the row and sweeps the old blob; delete sweeps; text re-upload is a new version', () => withCtx(async ({ ctx, a, app }) => {
  const one = await (await up(app, a, 'n.pdf', pdf(['one']))).json() as BotFile
  const two = await (await up(app, a, 'n.pdf', pdf(['two']))).json() as BotFile
  assert.equal(two.id, one.id)
  assert.equal(two.version, 2)
  assert.notEqual(two.blobId, one.blobId)
  assert.deepEqual(blobs(ctx), [two.blobId])
  const t1 = await (await up(app, a, 't.md', Buffer.from('v1'))).json() as BotFile
  const t2 = await (await up(app, a, 't.md', Buffer.from('v2'))).json() as BotFile
  assert.equal(t1.id, t2.id)
  assert.equal(t2.version, 2)
  assert.equal(diskFiles(ctx).versions.list(t2.id).length, 2)
  assert.equal((await app.request(`/api/files/${two.id}`, { method: 'DELETE', headers: A })).status, 200)
  assert.deepEqual(blobs(ctx), [two.blobId], 'in the Trash the blob is kept so Restore works')
  assert.equal((await app.request(`/api/files/trash?agentId=${a}`, { method: 'DELETE', headers: A })).status, 200)
  assert.deepEqual(blobs(ctx), [])
}))

test('blob route: bytes, nosniff, sandbox, filename sanitized, 404 for unknown', () => withCtx(async ({ app, a }) => {
  const f = await (await up(app, a, 'hello.pdf', hello())).json() as BotFile
  const r = await app.request(`/api/blobs/${f.blobId}?name=${encodeURIComponent('../x"y.pdf')}`, { headers: A })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('content-security-policy'), 'sandbox')
  assert.equal(r.headers.get('content-type'), 'application/pdf')
  assert.match(r.headers.get('content-disposition')!, /^inline; filename\*=UTF-8''x%22y\.pdf$/)
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), hello())
  const redirect = await app.request(`/api/files/${f.id}/blob`, { headers: A })
  assert.equal(redirect.status, 302)
  assert.equal((await app.request(`/api/blobs/${'0'.repeat(64)}`, { headers: A })).status, 404)
  assert.equal((await app.request('/api/blobs/..%2Fserver.json', { headers: A })).status, 404)
  assert.equal((await app.request(`/api/blobs/${f.blobId}`)).status, 401)
}))

test('grid route: sheets and capped rows for files and attachments; not for pdfs', () => withCtx(async ({ app, a }) => {
  const f = await (await up(app, a, 'book.xlsx', xlsx(300))).json() as BotFile
  const g = await (await app.request(`/api/files/${f.id}/grid?sheet=Data`, { headers: A })).json() as { sheets: string[]; rows: string[][] }
  assert.deepEqual(g.sheets, ['Data', 'Calc'])
  assert.equal(g.rows.length, 301)
  const c = await (await up(app, a, 'plain.csv', csv(), '/api/attachments')).json() as AttachmentRef
  assert.deepEqual(((await (await app.request(`/api/attachments/${c.id}/grid`, { headers: A })).json()) as { rows: string[][] }).rows[0], ['a', 'b'])
  const p = await (await up(app, a, 'hello.pdf', hello())).json() as BotFile
  assert.equal((await app.request(`/api/files/${p.id}/grid`, { headers: A })).status, 400)
}))

test('attachments: upload, delete frees the blob, sent survives, 24 h sweep, images refused', () => withCtx(async ({ ctx, a, app }) => {
  const r = await up(app, a, 'hello.pdf', hello(), '/api/attachments')
  const ref = await r.json() as AttachmentRef
  assert.deepEqual(ref, { id: ref.id, name: 'hello.pdf', kind: 'pdf', size: hello().length, pages: 2 })
  assert.equal(blobs(ctx).length, 1)
  assert.equal((await app.request(`/api/attachments/${ref.id}`, { method: 'DELETE', headers: A })).status, 200)
  assert.deepEqual(blobs(ctx), [])
  assert.equal((await up(app, a, 'pixel.png', png(), '/api/attachments')).status, 400)

  const old = await (await up(app, a, 'old.pdf', pdf(['old']), '/api/attachments')).json() as AttachmentRef
  const sent = await (await up(app, a, 'sent.pdf', pdf(['sent']), '/api/attachments')).json() as AttachmentRef
  attachments(ctx).put({ ...attachments(ctx).get(sent.id)!, sentAt: 1, createdAt: 1 })
  attachments(ctx).put({ ...attachments(ctx).get(old.id)!, createdAt: Date.now() - 25 * 3_600_000 })
  expire(ctx)
  assert.equal(attachments(ctx).get(old.id), undefined)
  assert.ok(attachments(ctx).get(sent.id))
  assert.equal(blobs(ctx).length, 1)
  assert.equal((await app.request(`/api/attachments/${sent.id}`, { method: 'DELETE', headers: A })).status, 400)
}))

test('attachment ids on send: unknown, foreign and already-sent are 400', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await (await up(app, a, 'n.md', Buffer.from('notes'), '/api/attachments')).json() as AttachmentRef
  const other = ctx.agents.create({ name: 'B' }).id
  const send = (agentId: string, ids: string[], messageId = Math.random().toString()) =>
    app.request('/api/sendPrompt', { method: 'POST', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ agentId, messageId, text: 'hi', attachments: ids }) })
  assert.equal((await send(a, ['nope'])).status, 400)
  assert.equal((await send(other, [ref.id])).status, 400)
  assert.equal((await send(a, Array(11).fill('x'))).status, 400)
  assert.equal(attachments(ctx).get(ref.id)!.sentAt, undefined)
  assert.equal((await send(a, [ref.id])).status, 200)
  await ctx.loop.idle(a).catch(() => {})
  const row = attachments(ctx).get(ref.id)!
  assert.ok(row.sentAt)
  assert.equal(row.sessionId, ctx.agents.get(a)!.currentSessionId)
  assert.equal((await send(a, [ref.id])).status, 400)
}, [[text('ok')]]))

test('budget: unsent attachments count; a blob already held is free', () => withCtx(async ({ ctx, a, app }) => {
  const b = ctx.agents.create({ name: 'B' }).id
  attachments(ctx).put({ id: 'big', agentId: a, blobId: 'f'.repeat(64), name: 'big.pdf', kind: 'pdf', size: 199 * 1048576, mediaType: 'application/pdf', text: '', createdAt: Date.now() } as Attachment)
  assert.equal(usedBytes(ctx, a), 199 * 1048576)
  const r = await up(app, a, 'hello.pdf', hello(), '/api/attachments')
  assert.equal(r.status, 200)
  const full = await up(app, a, 'hello2.pdf', pdf(['more text here ' + 'x'.repeat(2 * 1048576)]), '/api/files/upload')
  assert.equal(full.status, 413)
  assert.match(((await full.json()) as { error: string }).error, /file space is full/)
  assert.equal((await up(app, b, 'hello2.pdf', pdf(['ok']), '/api/files/upload')).status, 200)
}))

test('save to Files re-points the blob; onAgentDelete removes a Bot blobs', () => withCtx(async ({ ctx, a, app }) => {
  const ref = await (await up(app, a, 'hello.pdf', hello(), '/api/attachments')).json() as AttachmentRef
  const f = await (await app.request(`/api/attachments/${ref.id}/save`, { method: 'POST', headers: A })).json() as BotFile
  assert.equal(f.kind, 'pdf')
  assert.equal(f.blobId, attachments(ctx).get(ref.id)!.blobId)
  assert.equal(blobs(ctx).length, 1)
  const b = ctx.agents.create({ name: 'B' }).id
  await up(app, b, 'x.pdf', pdf(['bye']))
  assert.equal(blobs(ctx).length, 2)
  assert.equal((await app.request(`/api/agents/${b}`, { method: 'DELETE', headers: A })).status, 200)
  assert.equal(blobs(ctx).length, 1)
}))

test('taint: an owner upload does not taint file_read; a sourced binary file does', () => withCtx(async ({ ctx, a, app }) => {
  const f = await (await up(app, a, 'hello.pdf', hello())).json() as BotFile
  const clean = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
  await call(ctx, a, 'file_read', { id: f.id }, clean)
  assert.equal(clean.tainted, false)
  const files = diskFiles(ctx)
  files.put({ ...files.get(f.id)!, source: 'web' })
  const dirty = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
  await call(ctx, a, 'file_read', { id: f.id }, dirty)
  assert.equal(dirty.tainted, true)
  assert.ok(dirty.sources.has('web'))
}))

test('audit records name, kind, size and sha256 only', () => withCtx(async ({ ctx, a, app }) => {
  await up(app, a, 'secret.md', Buffer.from('TOP SECRET BODY'))
  const rows = ctx.db.prepare("SELECT data FROM audit WHERE kind='upload'").all().map((r) => (r as { data: string }).data)
  assert.equal(rows.length, 1)
  assert.doesNotMatch(rows[0]!, /TOP SECRET/)
  assert.match(rows[0]!, /"sha256":"[0-9a-f]{64}"/)
}))

const docBlock = (m: unknown) => JSON.stringify(m).includes('"type":"document"')
const sendWith = async (ctx: Ctx, a: string, app: ReturnType<typeof createApp>, name: string, bytes: Buffer, id: string) => {
  const ref = await (await up(app, a, name, bytes, '/api/attachments')).json() as AttachmentRef
  await ctx.loop.sendPrompt({ agentId: a, messageId: id, text: `see ${name}`, attachments: [ref.id] })
  await ctx.loop.idle(a)
  return ref
}

test('anthropic + pdf: native document block this turn only; history and the next turn carry text', () => withCtx(async ({ ctx, a, app, claude }) => {
  const ref = await sendWith(ctx, a, app, 'hello.pdf', hello(), 'm1')
  const first = claude.calls[0]!.messages.at(-1)!
  const block = (first.content as unknown as Array<Record<string, unknown>>).find((b) => b.type === 'document') as { title: string; source: { type: string; media_type: string; data: string } }
  assert.equal(block.title, 'hello.pdf')
  assert.deepEqual({ ...block.source, data: undefined }, { type: 'base64', media_type: 'application/pdf', data: undefined })
  assert.equal(Buffer.from(block.source.data, 'base64').equals(hello()), true)
  assert.equal(docBlock(ctx.msgs.load(ctx.agents.get(a)!.currentSessionId)), false)
  assert.match(JSON.stringify(ctx.msgs.load(ctx.agents.get(a)!.currentSessionId)), /Attached file \\"hello\.pdf\\" \(pdf, 2 pages\)/)
  const entry = ctx.tx.page(a).find((e) => e.body.kind === 'user_message')!.body
  assert.deepEqual(entry.kind === 'user_message' && entry.attachments, [ref])
  assert.equal(docBlock(entry), false)
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'and now?' })
  await ctx.loop.idle(a)
  assert.equal(docBlock(claude.calls[1]!.messages), false)
  assert.match(JSON.stringify(claude.calls[1]!.messages), /Second page text/)
}, [[text('a')], [text('b')]]))

test('non-document model, docx, and long pdf get the text block', () => withCtx(async ({ ctx, a, app, claude }) => {
  ctx.agents.update(a, { model: 'openai:gpt-5' } as never)
  await sendWith(ctx, a, app, 'hello.pdf', hello(), 'm1')
  assert.equal(docBlock(claude.calls[0]!.messages), false)
  assert.match(JSON.stringify(claude.calls[0]!.messages), /Hello page one/)
  ctx.agents.update(a, { model: 'claude-sonnet-4-5' } as never)
  await sendWith(ctx, a, app, 'memo.docx', docx(), 'm2')
  assert.equal(docBlock(claude.calls[1]!.messages), false)
  assert.match(JSON.stringify(claude.calls[1]!.messages), /Region\\tSales/)
  const long = await (await up(app, a, 'long.pdf', pdf(Array.from({ length: 101 }, (_, i) => `p${i}`)), '/api/attachments')).json() as AttachmentRef
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm3', text: 'long', attachments: [long.id] })
  await ctx.loop.idle(a)
  assert.equal(docBlock(claude.calls[2]!.messages), false)
  assert.match(JSON.stringify(claude.calls[2]!.messages), /101 pages: only the text/)
}, [[text('a')], [text('b')], [text('c')]]))

test('parts() never emits a document block', () => {
  const out = parts({ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'document', title: 't', source: { type: 'base64', media_type: 'application/pdf', data: 'AA==' } }] as never }, true)
  assert.deepEqual(out.map((p) => p.k), ['text'])
})

test('queued messages with attachments coalesce, but never past 10', () => withCtx(async ({ ctx, a, app, claude }) => {
  ctx.loop.batchMs = 300
  const ids = async (n: number) => Promise.all(Array.from({ length: n }, async (_, i) => ((await (await up(app, a, `n${i}-${Math.random()}.md`, Buffer.from(`note ${i}`), '/api/attachments')).json()) as AttachmentRef).id))
  const [x, y] = [await ids(2), await ids(1)]
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c1', text: 'one', attachments: x })
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c2', text: 'two', attachments: y })
  await ctx.loop.idle(a)
  assert.equal(claude.calls.length, 1)
  assert.equal((JSON.stringify(claude.calls[0]!.messages).match(/Attached file/g) ?? []).length, 3)
  const [big, more] = [await ids(6), await ids(5)]
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c3', text: 'three', attachments: big })
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c4', text: 'four', attachments: more })
  await ctx.loop.idle(a)
  assert.equal(claude.calls.length, 3)
}, [[text('a')], [text('b')], [text('c')]]))
