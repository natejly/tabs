import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mock, test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { putBlob, readBlob } from '../../uploads/blobs.js'
import { docx, hello } from '../../uploads/fixtures/make-fixtures.js'
import { stage } from '../boathouse-browser/upload.js'
import { fileBytes } from '../librarybackup/engine.js'
import { expire, serial, sweep } from './attach.js'
import { adoptDelivered, storeDelivered } from './deliver.js'
import { diskFiles, FileStore, KEEP_VERSIONS, TRASH_DAYS, WAIT_DAYS } from './disk.js'
import { libraryBytes } from './export.js'
import { filesDir, indexFile, type OwnerRef } from './paths.js'
import { createFile, deleteFile, files, inlinedFiles, takeOwnerEdits, transferFile, versions, writeFile } from './tools.js'

// A file too big to read whole must never turn into an empty one: not in the Library, not on disk, not in a copy.

const A = { authorization: 'Bearer tok' }
const READ_LIMIT = 100 * 1_048_576
const OLD = new Date(Date.now() - 60_000)
/** A sparse file of `size` bytes with a recognisable start and end, written a minute ago (so nothing takes it for a file still being written). */
function sparse(abs: string, size = READ_LIMIT + 1): void {
  fs.rmSync(abs, { force: true })
  const fd = fs.openSync(abs, 'w')
  fs.writeSync(fd, 'HEAD', 0)
  fs.writeSync(fd, 'TAIL', size - 4)
  fs.closeSync(fd)
  fs.utimesSync(abs, OLD, OLD)
}
/** Enough to tell the very same file, never rewritten or replaced. */
const mark = (abs: string) => { const s = fs.statSync(abs); return { ino: s.ino, size: s.size, mtime: s.mtimeMs } }
const withCtx = async (fn: (x: { ctx: Ctx; a: string; ref: OwnerRef; dir: string; app: ReturnType<typeof createApp> }) => Promise<void>) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, ref = { id: a, shared: false }
    ctx.plugins.start() // wires the text extraction of files that appear in the folder
    diskFiles(ctx).ensure(ref)
    await fn({ ctx, a, ref, dir: filesDir(ctx.cfg.dataRoot, ref), app: createApp(ctx, 'tok') })
  } finally { cleanup() }
}

for (const name of ['report.pdf', 'memo.docx', 'book.xlsx', 'deck.pptx', 'scan.png']) {
  test(`deliver: a ${name.split('.')[1]} too big to read is delivered where it is, whole, and never stored as an empty file`, () => withCtx(async ({ ctx, a, ref, dir }) => {
    const abs = path.join(dir, name)
    sparse(abs)
    const before = mark(abs)
    const row = await adoptDelivered(ctx, a, name, { source: 'web' })
    assert.equal(row.size, READ_LIMIT + 1, 'the row says how big the file is')
    assert.equal(row.blobId, undefined, 'nothing was copied, so there is no (empty) stored original')
    assert.deepEqual([row.kind, row.path, row.author, row.source, !!row.delivered, row.text], ['other', name, 'bot', 'web', true, ''])
    diskFiles(ctx).reconcile(ref)
    assert.deepEqual(files(ctx).meta(a).map((f) => [f.id, f.version, f.size]), [[row.id, row.version, READ_LIMIT + 1]], 'one row, unchanged by the next look at the folder')
    assert.deepEqual(mark(abs), before, 'the file on disk was not touched')
  }))
}

test('deliver: a bigger rewrite of a file that was delivered before keeps the new file on disk (it was overwritten with 0 bytes)', () => withCtx(async ({ ctx, a, ref, dir }) => {
  const abs = path.join(dir, 'report.pdf')
  fs.writeFileSync(abs, hello()); fs.utimesSync(abs, OLD, OLD)
  const v1 = await adoptDelivered(ctx, a, 'report.pdf')
  assert.equal(v1.kind, 'pdf'); assert.ok(v1.blobId)
  for (const fresh of [false, true]) { // `fresh`: written this very moment, when the folder scan would still leave it alone
    sparse(abs, READ_LIMIT + (fresh ? 9 : 1))
    if (fresh) fs.utimesSync(abs, new Date(), new Date())
    const before = mark(abs)
    const row = await adoptDelivered(ctx, a, 'report.pdf')
    assert.deepEqual(mark(abs), before, 'the original is the same file with the same bytes')
    assert.deepEqual([row.id, row.kind, row.blobId, row.size, row.text], [v1.id, 'other', undefined, before.size, ''], 'the same Library file, now served from the folder')
    assert.ok(row.version > v1.version)
    diskFiles(ctx).reconcile(ref)
    assert.deepEqual(mark(abs), before)
    assert.equal(files(ctx).get(row.id)!.size, before.size)
  }
}))

const get = async (app: ReturnType<typeof createApp>, url: string) => {
  const r = await app.request(url, { headers: A })
  return r.status === 302 ? app.request(r.headers.get('location')!, { headers: A }) : r
}
const bytesAt = async (app: ReturnType<typeof createApp>, id: string) => {
  const r = await get(app, `/api/files/${id}/blob`)
  assert.equal(r.status, 200, await r.clone().text().then((t) => t.slice(0, 200)))
  return Buffer.from(await r.arrayBuffer())
}
const post = (app: ReturnType<typeof createApp>, url: string, body: unknown = {}, method = 'POST') => app.request(url, { method, headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const upload = async (app: ReturnType<typeof createApp>, agentId: string, name: string, bytes: Buffer) => {
  const f = new FormData()
  f.set('agentId', agentId); f.set('file', new File([new Uint8Array(bytes)], name))
  const r = await app.request('/api/files/upload', { method: 'POST', headers: A, body: f })
  assert.equal(r.status, 200, await r.clone().text())
  return (await r.json()) as BotFile
}
const quiet = (abs: string, bytes: Buffer) => { fs.writeFileSync(abs, bytes); fs.utimesSync(abs, OLD, OLD) }
const until = async (ok: () => boolean, what: string) => { for (const end = Date.now() + 20_000; !ok();) { assert.ok(Date.now() < end, `timed out: ${what}`); await new Promise((r) => setTimeout(r, 20)) } }
const mp4 = (tail: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from(tail)])

test('refresh: a file saved again while its last save is still being read keeps the newer save on disk, and that one ends up stored', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir }) => {
  const abs = path.join(dir, 'report.pdf'), v2 = Buffer.concat([hello(), Buffer.from('\n% second save')]), v3 = Buffer.concat([hello(), Buffer.from('\n% third save, a little longer')])
  quiet(abs, hello())
  const f = await adoptDelivered(ctx, a, 'report.pdf')
  quiet(abs, v2)
  diskFiles(ctx).reconcile(ref) // reads the second save now and stores it when its turn comes
  fs.writeFileSync(abs, v3)
  const seen = new Set<string>()
  await until(() => {
    seen.add(fs.readFileSync(abs, 'latin1').slice(-12))
    diskFiles(ctx).reconcile(ref)
    const cur = files(ctx).get(f.id)
    return !!cur?.blobId && !diskFiles(ctx).stale(f.id) && !!readBlob(ctx.cfg.dataRoot, cur.blobId)?.equals(v3)
  }, 'the third save is stored')
  assert.deepEqual([...seen], [v3.toString('latin1').slice(-12)], 'the third save was never overwritten')
  assert.ok(fs.readFileSync(abs).equals(v3))
}))

test('refresh: a big CSV upload the Bot then rewrote in its folder and delivered is served as the new file', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const csv = (n: string) => Buffer.from(`a,b\n${`${n},2\n`.repeat(300_000)}`)
  const up = await upload(app, a, 'data.csv', csv('1'))
  assert.ok(up.blobId, 'too long for a text row: kept as an original')
  for (const settled of [true, false]) {
    fs.writeFileSync(path.join(dir, 'data.csv'), csv(settled ? '33' : '4'))
    if (settled) fs.utimesSync(path.join(dir, 'data.csv'), OLD, OLD)
    const row = await adoptDelivered(ctx, a, 'data.csv')
    assert.equal(row.id, up.id)
    assert.ok((await bytesAt(app, up.id)).equals(csv(settled ? '33' : '4')))
    diskFiles(ctx).reconcile(ref)
    assert.ok((await bytesAt(app, up.id)).equals(csv(settled ? '33' : '4')))
  }
}))

test('a file only the folder holds can be downloaded: the bytes come from the folder', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  sparse(path.join(dir, 'report.pdf'))
  const big = await adoptDelivered(ctx, a, 'report.pdf')
  const r = await get(app, `/api/files/${big.id}/blob`)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-length'), String(READ_LIMIT + 1))
  assert.match(r.headers.get('content-disposition')!, /^attachment; filename\*=UTF-8''report\.pdf$/)
  assert.equal(r.headers.get('content-security-policy'), 'sandbox')
  const b = Buffer.from(await r.arrayBuffer())
  assert.deepEqual([b.length, b.toString('latin1', 0, 4), b.toString('latin1', b.length - 4)], [READ_LIMIT + 1, 'HEAD', 'TAIL'])
  const long = `# Long\n${'line of text\n'.repeat(100_000)}`
  quiet(path.join(dir, 'long.md'), Buffer.from(long)); quiet(path.join(dir, 'raw.bin'), Buffer.from([0, 1, 2])); quiet(path.join(dir, 'short.md'), Buffer.from('# hi'))
  diskFiles(ctx).reconcile(ref)
  const by = (n: string) => files(ctx).byPath(ref, n)!
  assert.equal((await bytesAt(app, by('long.md').id)).toString(), long)
  assert.deepEqual([...await bytesAt(app, by('raw.bin').id)], [0, 1, 2])
  assert.equal((await get(app, `/api/files/${by('short.md').id}/blob`)).status, 404, 'a note is read from its row, as before')
  fs.rmSync(path.join(dir, 'raw.bin'))
  fs.symlinkSync('/etc/hostname', path.join(dir, 'raw.bin'))
  assert.equal((await get(app, `/api/files/${by('raw.bin').id}/blob`)).status, 404, 'a link planted in its place is not followed')
}))

test('duplicate: a file with no readable text is copied whole, not made from its empty text', () => withCtx(async ({ ctx, ref, dir, app }) => {
  const long = Buffer.from(`# Long\n${'line of text\n'.repeat(100_000)}`)
  fs.mkdirSync(path.join(dir, 'in'), { recursive: true })
  quiet(path.join(dir, 'in', 'long.md'), Buffer.from('# Long'))
  diskFiles(ctx).reconcile(ref)
  quiet(path.join(dir, 'in', 'long.md'), long) // a note that grew past what the row holds as text
  quiet(path.join(dir, 'in', 'raw.zip'), Buffer.from([80, 75, 0, 1]))
  diskFiles(ctx).reconcile(ref, { author: 'bot', source: 'web' })
  for (const [name, copy, bytes] of [['in/long.md', 'in/long copy.md', long], ['in/raw.zip', 'in/raw copy.zip', Buffer.from([80, 75, 0, 1])]] as const) {
    const f = files(ctx).byPath(ref, name)!
    const r = await post(app, `/api/files/${f.id}/duplicate`)
    assert.equal(r.status, 200, await r.clone().text())
    const row = (await r.json()) as BotFile
    assert.deepEqual([row.path, row.version, row.size, row.kind, row.source], [copy, 1, bytes.length, f.kind, 'web'])
    assert.notEqual(row.id, f.id)
    diskFiles(ctx).reconcile(ref)
    assert.ok(files(ctx).get(row.id), 'the copy is still there after the next look at the folder')
    assert.ok(fs.readFileSync(path.join(dir, ...copy.split('/'))).equals(bytes))
    assert.ok(fs.readFileSync(path.join(dir, ...name.split('/'))).equals(bytes))
  }
}))

test('upload: a new file of the same name replaces one only the folder held, and the old one is in the Trash, whole', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  quiet(path.join(dir, 'clip.mp4'), mp4('the owner dropped this one in'))
  diskFiles(ctx).reconcile(ref)
  const old = files(ctx).byPath(ref, 'clip.mp4')!
  assert.equal(old.blobId, undefined)
  const up = await upload(app, a, 'clip.mp4', mp4('uploaded'))
  diskFiles(ctx).reconcile(ref)
  assert.equal(up.id, old.id)
  assert.ok((await bytesAt(app, up.id)).equals(mp4('uploaded')), 'the upload is what the Library now has')
  const [t, ...more] = diskFiles(ctx).trash(ref)
  assert.deepEqual([t?.path, more.length], ['clip.mp4', 0])
  const back = diskFiles(ctx).restore(ref, t!.tid)
  assert.equal(back.path, 'clip (restored).mp4')
  assert.ok((await bytesAt(app, back.id)).equals(mp4('the owner dropped this one in')))
  // the very same bytes again: nothing to put aside
  quiet(path.join(dir, 'same.mp4'), mp4('same')); diskFiles(ctx).reconcile(ref)
  await upload(app, a, 'same.mp4', mp4('same'))
  assert.equal(diskFiles(ctx).trash(ref).length, 0)
  // a small note uploaded over one too long to be a text row
  quiet(path.join(dir, 'log.md'), Buffer.from('x'.repeat(1_100_000))); diskFiles(ctx).reconcile(ref)
  await upload(app, a, 'log.md', Buffer.from('# new'))
  assert.equal(fs.readFileSync(path.join(dir, 'log.md'), 'utf8'), '# new')
  assert.deepEqual(diskFiles(ctx).trash(ref).map((x) => [x.path, x.size]), [['log.md', 1_100_000]])
  // and one over a long stored CSV that another app saved again this very moment
  const csv = path.join(dir, 'tides.csv'), edited = Buffer.from('a,b\n' + '3,4\n'.repeat(300_000))
  await upload(app, a, 'tides.csv', Buffer.from('a,b\n' + '1,2\n'.repeat(300_000)))
  fs.writeFileSync(csv, edited)
  await upload(app, a, 'tides.csv', Buffer.from('a,b\n5,6\n'))
  assert.equal(fs.readFileSync(csv, 'utf8'), 'a,b\n5,6\n')
  const kept = diskFiles(ctx).trash(ref).filter((x) => x.path === 'tides.csv')
  assert.equal(kept.length, 1)
  assert.ok((await bytesAt(app, diskFiles(ctx).restore(ref, kept[0]!.tid).id)).equals(edited), 'the edited one can be put back')
}))

test('upload: a stored file whose copy in the folder was just rewritten, and not read yet, is not written over: that copy is in the Trash', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'report.pdf')
  const edits: [string, () => void][] = [
    ['too big to read', () => sparse(abs)],
    ['too big to read, from this very moment', () => { sparse(abs); fs.utimesSync(abs, new Date(), new Date()) }],
    ['an edit from this very moment', () => fs.writeFileSync(abs, Buffer.concat([hello(), Buffer.from('% edited in another app')]))],
  ]
  for (const [i, [what, edit]] of edits.entries()) {
    quiet(abs, Buffer.concat([hello(), Buffer.from(`% delivered ${i}`)])); await adoptDelivered(ctx, a, 'report.pdf')
    edit()
    const before = mark(abs), fresh = Buffer.concat([hello(), Buffer.from(`% upload ${i}`)])
    const up = await upload(app, a, 'report.pdf', fresh)
    assert.ok((await bytesAt(app, up.id)).equals(fresh), what)
    if (fs.existsSync(abs)) assert.ok(fs.readFileSync(abs).equals(fresh), what) // (an upload need not have a copy in the folder)
    const kept = diskFiles(ctx).trash(ref)
    assert.equal(kept.length, i + 1, what)
    assert.ok(kept.some((t) => t.path === 'report.pdf' && fs.statSync(path.join(dir, '.trash', t.tid, 'data')).ino === before.ino), what)
  }
  const last = diskFiles(ctx).trash(ref)[0]!, back = diskFiles(ctx).restore(ref, last.tid)
  assert.ok((await bytesAt(app, back.id)).toString('latin1').endsWith('% edited in another app'))
  for (let i = 0; i < 200 && files(ctx).get(back.id)!.kind !== 'pdf'; i++) await new Promise((r) => setTimeout(r, 50))
  assert.equal(files(ctx).get(back.id)!.kind, 'pdf', 'put back, it opens in its viewer again')
  quiet(abs, hello()); await adoptDelivered(ctx, a, 'report.pdf')
  await upload(app, a, 'report.pdf', Buffer.concat([hello(), Buffer.from('% last')]))
  assert.ok(fs.readFileSync(abs).toString('latin1').endsWith('% last'))
  assert.equal(diskFiles(ctx).trash(ref).length, edits.length - 1, 'a copy that is just what was stored is not kept')
}))

test('deliver: a file from outside the folder with the name of a big one in it wins, and the big one is in the Trash, whole', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'report.pdf')
  sparse(abs)
  const big = await adoptDelivered(ctx, a, 'report.pdf')
  const before = mark(abs)
  const row = await storeDelivered(ctx, a, 'report.pdf', hello())
  assert.deepEqual([row.id, row.kind], [big.id, 'pdf'])
  diskFiles(ctx).reconcile(ref)
  assert.ok((await bytesAt(app, row.id)).equals(hello()))
  const [t] = diskFiles(ctx).trash(ref)
  assert.equal(t?.size, READ_LIMIT + 1)
  assert.deepEqual(mark(path.join(dir, '.trash', t!.tid, 'data')), before)
}))

test('a note too long to read as text: the editor cannot save over it, no empty version is recorded, and restoring an old version puts it in the Trash', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const f = createFile(ctx, a, 'notes.md', '# short', 'owner'), abs = path.join(dir, 'notes.md')
  const long = Buffer.from('n'.repeat(1_200_000))
  quiet(abs, long); diskFiles(ctx).reconcile(ref)
  const cur = files(ctx).get(f.id)!
  assert.deepEqual([cur.kind, cur.text, cur.size], ['md', '', long.length])
  for (const draft of [false, true]) {
    const r = await post(app, `/api/files/${f.id}`, { baseVersion: cur.version, text: 'typed into an editor that looked empty', draft }, 'PUT')
    assert.equal(r.status, 400)
    assert.match(((await r.json()) as { error: string }).error, /too long to edit here/)
  }
  assert.equal((await post(app, `/api/files/${f.id}/commit`)).status, 200)
  assert.equal(files(ctx).get(f.id)!.version, cur.version, 'nothing to commit')
  await files(ctx).move(f.id, 'renamed.md')
  writeFile(ctx, { ...files(ctx).get(f.id)!, name: 'again.md' }, 'agent')
  assert.ok(fs.readFileSync(path.join(dir, 'again.md')).equals(long), 'a rename keeps the bytes')
  assert.deepEqual(versions(ctx).list(f.id).map((v) => versions(ctx).get(v.id)!.text), ['# short'], 'no version pretends the file was empty')
  const r = await post(app, `/api/files/${f.id}/restore`, { version: 1 })
  assert.equal(r.status, 200, await r.clone().text())
  assert.equal(fs.readFileSync(path.join(dir, 'notes.md'), 'utf8'), '# short')
  const [t] = diskFiles(ctx).trash(ref)
  assert.equal(t?.size, long.length)
  assert.ok(fs.readFileSync(path.join(dir, '.trash', t!.tid, 'data')).equals(long))
}))

test('sync and backup: a stored file replaced on disk by one too big to read is served and backed up as the new one, in a Bot\'s folder and a crew\'s', () => withCtx(async ({ ctx, a, app }) => {
  ctx.store('crews').put({ id: 'c1', name: 'Crew', memberIds: [a], createdAt: 1 } as never)
  for (const ref of [{ id: a, shared: false }, { id: 'c1', shared: true }]) {
    const store = diskFiles(ctx), abs = path.join(store.ensure(ref), 'report.pdf')
    const v1 = store.put({ id: `f-${ref.id}`, agentId: ref.id, ...(ref.shared ? { ownerKind: 'crew' as const } : {}), name: 'report.pdf', kind: 'pdf', version: 1, text: 'old text', blobId: putBlob(ctx.cfg.dataRoot, hello()), mediaType: 'application/pdf', pages: 1, size: hello().length, createdAt: 1, updatedAt: 1 })
    sparse(abs)
    const before = mark(abs)
    store.reconcile(ref)
    const now = store.get(v1.id)!
    assert.deepEqual([now.kind, now.blobId, now.pages, now.text, now.size, now.version], ['other', undefined, undefined, '', READ_LIMIT + 1, 2])
    assert.equal(store.stale(v1.id), false)
    assert.equal((await bytesAt(app, v1.id)).length, READ_LIMIT + 1)
    assert.equal(fileBytes(ctx, now)?.length, READ_LIMIT + 1, 'the backup sends the file as it is now')
    assert.deepEqual(mark(abs), before)
  }
}))

test('versions: the saved originals of a Word file survive a delivery too big to read, and restoring one puts the big file in the Trash', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'memo.docx')
  const up = await upload(app, a, 'memo.docx', docx())
  const saved = await app.request(`/api/files/${up.id}/office?baseVersion=${up.version}`, { method: 'PUT', headers: A, body: new Uint8Array(docx()) })
  assert.equal(saved.status, 200, await saved.clone().text())
  sparse(abs)
  const big = await adoptDelivered(ctx, a, 'memo.docx')
  assert.deepEqual([big.id, big.kind, big.blobId], [up.id, 'other', undefined])
  sweep(ctx)
  const r = await post(app, `/api/files/${up.id}/restore`, { version: up.version })
  assert.equal(r.status, 200, await r.clone().text())
  diskFiles(ctx).reconcile(ref)
  assert.deepEqual([files(ctx).get(up.id)!.kind, (await bytesAt(app, up.id)).equals(docx())], ['docx', true])
  assert.deepEqual(diskFiles(ctx).trash(ref).map((t) => [t.path, t.size]), [['memo.docx', READ_LIMIT + 1]])
}))

test('copies for a computer or a web page: a file that cannot be read is an error, never an empty copy', () => withCtx(async ({ ctx, a, ref, dir }) => {
  quiet(path.join(dir, 'data.zip'), Buffer.from([80, 75, 3, 4, 0, 9]))
  diskFiles(ctx).reconcile(ref)
  const f = files(ctx).byPath(ref, 'data.zip')!
  const c = { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's', mSessionId: 's' }, turn: { sources: new Set() } } as unknown as ToolCtx
  assert.deepEqual([...libraryBytes(ctx, f)], [80, 75, 3, 4, 0, 9])
  assert.deepEqual([...fs.readFileSync(stage(c, f))], [80, 75, 3, 4, 0, 9], 'the page gets the file, not 0 bytes')
  fs.rmSync(path.join(dir, 'data.zip'))
  assert.throws(() => libraryBytes(ctx, f), /"data\.zip" could not be read/)
  assert.throws(() => stage(c, f), /could not be read/)
  quiet(path.join(dir, 'empty.txt'), Buffer.alloc(0)); diskFiles(ctx).reconcile(ref)
  assert.equal(libraryBytes(ctx, files(ctx).byPath(ref, 'empty.txt')!).length, 0, 'a file that really is empty is still copied')
}))

const csvOf = (n: string) => Buffer.from(`a,b\n${`${n},2\n`.repeat(300_000)}`)
/** An index written before it kept which originals each history holds. */
const forget = (ctx: Ctx) => { for (const o of diskFiles(ctx).all()) { for (const e of [...o.entries.values(), ...[...o.trashRecs.values()].map((r) => r.entry)]) delete e.held; o.save() } }
/** The files part of a server start: everything the store knows comes from disk again. */
const restart = (ctx: Ctx) => {
  const d = diskFiles(ctx), { adopted } = d
  for (const o of d.all()) { o.watcher?.close(); clearTimeout(o.timer); clearTimeout(o.settle) }
  Object.assign(d, new FileStore(ctx), { adopted })
  d.reconcileAll(); d.sweepTrash(); expire(ctx)
}
const listOf = (dir: string, name: string) => path.join(dir, '.history', name, 'meta.json')
const originals = (ctx: Ctx, id: string) => versions(ctx).list(id).map((v) => [v.version, (v as { blobId?: string }).blobId]).filter(([, b]) => b)
/** A Word file uploaded and then saved in the app: only its first version still holds the upload. */
const savedTwice = async (ctx: Ctx, app: ReturnType<typeof createApp>, agentId: string, name = 'memo.docx') => {
  const first = await upload(app, agentId, name, docx()), second = docx({ 'docProps/app.xml': '<x/>' })
  const r = await app.request(`/api/files/${first.id}/office?baseVersion=${first.version}`, { method: 'PUT', headers: A, body: new Uint8Array(second) })
  assert.equal(r.status, 200, await r.clone().text())
  return { id: first.id, first: first.blobId!, version: first.version, second }
}
const trashed = (ctx: Ctx, ref: OwnerRef) => diskFiles(ctx).trash(ref).map((t) => ({ ...t, bytes: fs.readFileSync(path.join(filesDir(ctx.cfg.dataRoot, ref), '.trash', t.tid, 'data')) }))

test('upload: the very original a stored file had comes back over a copy that was changed in the folder, and that copy is in the Trash', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const good = Buffer.concat([hello(), Buffer.from('% good')])
  const cases: [string, Buffer, Buffer][] = [
    ['same.csv', csvOf('1'), csvOf('9')], // the wrong edit is as long as the original
    ['longer.csv', csvOf('1'), csvOf('99')],
    ['report.pdf', good, Buffer.from('%PDF-1.4 broken')], // nothing can be read from it, so the row stays on its old original
  ]
  for (const [name, original, wrong] of cases) {
    for (const looked of [true, false]) { // `looked`: the folder was read since the change
      const abs = path.join(dir, name), before = diskFiles(ctx).trash(ref).length
      const up = await upload(app, a, name, original)
      quiet(abs, wrong)
      if (looked) { diskFiles(ctx).reconcile(ref); assert.ok(diskFiles(ctx).stale(up.id)) }
      assert.ok((await bytesAt(app, up.id)).equals(wrong), `${name}: the changed copy is what the Library has`)
      const again = await upload(app, a, name, original)
      assert.equal(again.id, up.id)
      for (const _ of [1, 2]) {
        assert.ok((await bytesAt(app, up.id)).equals(original), `${name}: the upload is what the Library has now`)
        assert.ok(fileBytes(ctx, files(ctx).get(up.id)!)?.equals(original), `${name}: and what is backed up`)
        assert.ok(fs.readFileSync(abs).equals(original))
        diskFiles(ctx).reconcile(ref)
        assert.equal(diskFiles(ctx).stale(up.id), false)
      }
      const kept = trashed(ctx, ref)
      assert.equal(kept.length, before + 1, name)
      assert.ok(kept.some((t) => t.path === name && t.bytes.equals(wrong)), `${name}: the changed copy can be put back`)
    }
  }
}))

test('restore: the version a Word file is already on comes back over a broken copy in the folder; a move or a mark on the row does not touch that copy', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'memo.docx'), broken = Buffer.from('PK broken')
  quiet(abs, docx())
  const f = await adoptDelivered(ctx, a, 'memo.docx')
  const saved = (await (await app.request(`/api/files/${f.id}/office?baseVersion=${f.version}`, { method: 'PUT', headers: A, body: new Uint8Array(docx()) })).json()) as BotFile
  quiet(abs, broken); diskFiles(ctx).reconcile(ref)
  files(ctx).put({ ...files(ctx).get(f.id)!, delivered: 1 })
  files(ctx).move(f.id, 'in/letter.docx')
  assert.deepEqual([diskFiles(ctx).stale(f.id), fs.existsSync(abs), diskFiles(ctx).trash(ref).length], [true, false, 0])
  assert.ok((await bytesAt(app, f.id)).equals(broken), 'still the newer content, under its new name')
  assert.equal(versions(ctx).list(f.id).length, 2, 'its versions moved with it')
  const r = await post(app, `/api/files/${f.id}/restore`, { version: saved.version })
  assert.equal(r.status, 200, await r.clone().text())
  for (const _ of [1, 2]) { assert.ok((await bytesAt(app, f.id)).equals(docx())); diskFiles(ctx).reconcile(ref) }
  assert.deepEqual(trashed(ctx, ref).map((t) => t.bytes.toString()), ['PK broken'])
}))

test('a note replaced by a stored file of the same name is in the Trash with its versions, a long one and a short one', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const long = Buffer.from('mine '.repeat(300_000)), other = Buffer.from('theirs '.repeat(200_000))
  const replace: [string, (name: string) => Promise<BotFile>][] = [['an upload', (n) => upload(app, a, n, other)], ['a delivery', (n) => storeDelivered(ctx, a, n, other)]]
  for (const [i, [what, put]] of replace.entries()) {
    for (const size of ['long', 'short']) {
      const name = `${size}${i}.md`, abs = path.join(dir, name)
      const f = createFile(ctx, a, name, '# first', 'owner')
      writeFile(ctx, { ...f, text: '# second' }, 'owner')
      if (size === 'long') { quiet(abs, long); diskFiles(ctx).reconcile(ref) }
      const was = fs.readFileSync(abs)
      const now = await put(name)
      assert.equal(now.id, f.id)
      assert.ok((await bytesAt(app, now.id)).equals(other), what)
      const [t, ...more] = trashed(ctx, ref).filter((x) => x.path === name)
      assert.ok(t && !more.length && t.bytes.equals(was), `${what} over a ${size} note`)
      const back = diskFiles(ctx).restore(ref, t.tid)
      assert.deepEqual([back.kind, back.source, versions(ctx).list(back.id).map((v) => versions(ctx).get(v.id)!.text)], ['md', undefined, ['# first', '# second']])
      assert.ok(fs.readFileSync(path.join(dir, back.path!)).equals(was))
      assert.equal(versions(ctx).list(now.id).length, 0, 'the new file does not take over the old one\'s versions')
    }
  }
  // delivered in place under another ending: the file itself is only read
  createFile(ctx, a, 'draft.md', '# not a PDF', 'owner')
  files(ctx).move(files(ctx).byPath(ref, 'draft.md')!.id, 'draft.pdf')
  const before = mark(path.join(dir, 'draft.pdf'))
  await adoptDelivered(ctx, a, 'draft.pdf')
  assert.deepEqual(mark(path.join(dir, 'draft.pdf')), before)
}))

test('Trash: content nobody has been named for yet does not come back as clean', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const web = Buffer.concat([hello(), Buffer.from('% written by the shell')]), mine = Buffer.concat([hello(), Buffer.from('% mine')])
  const long = (c: string, n = 1_200_000) => Buffer.from(c.repeat(n))
  const agent = () => ctx.agents.get(a)!
  ctx.agents.setStatus(a, 'working') // mid-turn: the folder is not looked at until the turn ends
  const cases: [string, Buffer, Buffer, string, (id: string, name: string) => unknown][] = [
    ['delivered.pdf', hello(), web, 'web', (_id, n) => storeDelivered(ctx, a, n, mine, { source: 'web' })],
    ['uploaded.pdf', hello(), web, 'unknown-source', (_id, n) => upload(app, a, n, mine)],
    ['deleted.pdf', hello(), web, 'unknown-source', (id) => deleteFile(ctx, id)],
    ['big.md', long('a'), long('b', 1_300_000), 'web', (_id, n) => storeDelivered(ctx, a, n, Buffer.from('# short'), { source: 'web' })],
    ['grown.md', long('a'), long('b', 1_300_000), 'web', (_id, n) => storeDelivered(ctx, a, n, Buffer.from('# short'), { source: 'web' })],
    ['note.md', Buffer.from('# mine'), Buffer.from('# from the web'), 'web', (_id, n) => storeDelivered(ctx, a, n, long('c'), { source: 'web' })],
    ['read.pdf', hello(), hello(), '', (id) => deleteFile(ctx, id)], // unchanged since it was read: as clean as it was
  ]
  for (const [name, first, changed, source, replace] of cases) {
    const abs = path.join(dir, name)
    if (name === 'grown.md') { quiet(abs, Buffer.from('# a note first')); diskFiles(ctx).reconcile(ref) }
    quiet(abs, first)
    const f = await adoptDelivered(ctx, a, name)
    assert.equal(f.source, undefined)
    if (source) quiet(abs, changed)
    await replace(f.id, name)
    const [t, ...more] = trashed(ctx, ref).filter((x) => x.path === name)
    assert.ok(t && !more.length && t.bytes.equals(changed), name)
    const back = diskFiles(ctx).restore(ref, t.tid)
    assert.equal(back.source ?? '', source, name)
    diskFiles(ctx).reconcile(ref)
    if (name.endsWith('.pdf')) await until(() => files(ctx).get(back.id)!.kind === 'pdf' && !diskFiles(ctx).stale(back.id), `${name} is read again`)
    assert.equal(files(ctx).get(back.id)!.source ?? '', source, name)
    assert.equal(inlinedFiles(ctx, agent()).some((x) => x.id === back.id), !source, name)
  }
}))

test('editor: a draft over the limit is refused, the last good text stays, and a shorter one is saved again', () => withCtx(async ({ ctx, a, dir, app }) => {
  const f = createFile(ctx, a, 'log.md', '# good', 'owner')
  const put = async (text: string, baseRev: number) => { const r = await post(app, `/api/files/${f.id}`, { baseVersion: 1, text, draft: true, baseRev }, 'PUT'); return { status: r.status, body: (await r.json()) as BotFile & { error?: string } } }
  for (const text of ['x'.repeat(1_048_580), '\u00e9'.repeat(600_000)]) { // the second is over in bytes, not in characters
    const over = await put(text, f.updatedAt)
    assert.equal(over.status, 400)
    assert.match(over.body.error!, /too long to save here/)
    assert.equal(fs.readFileSync(path.join(dir, 'log.md'), 'utf8'), '# good')
  }
  const full = await put('x'.repeat(1_048_576), f.updatedAt)
  assert.deepEqual([full.status, full.body.text.length], [200, 1_048_576])
  assert.equal((await put('back under it', full.body.updatedAt)).status, 200)
  assert.equal(files(ctx).get(f.id)!.text, 'back under it')
}))

test('a dropped PDF that is only touched, or renamed, while it waits to be read still gets its text', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir }) => {
  let go = () => {}
  const turn = new Promise<void>((r) => { go = r }), busy = serial(() => turn) // another file is being read
  for (const n of ['touched.pdf', 'renamed.pdf']) quiet(path.join(dir, n), hello())
  diskFiles(ctx).reconcile(ref)
  const id = (n: string) => files(ctx).byPath(ref, n)!.id, touched = id('touched.pdf'), renamed = id('renamed.pdf')
  fs.utimesSync(path.join(dir, 'touched.pdf'), new Date(), new Date())
  files(ctx).move(renamed, 'in/new name.pdf')
  go(); await busy
  await until(() => [touched, renamed].every((x) => files(ctx).get(x)?.kind === 'pdf'), 'both are read')
  diskFiles(ctx).reconcileAll()
  assert.deepEqual(files(ctx).list(a).map((f) => [f.path, f.kind, !!f.text, !!f.blobId]).sort(), [['in/new name.pdf', 'pdf', true, true], ['touched.pdf', 'pdf', true, true]])
}))

test('a table that was too big to read, rewritten small, is a table again', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'huge.csv')
  const up = await upload(app, a, 'huge.csv', csvOf('1'))
  sparse(abs)
  assert.equal((await adoptDelivered(ctx, a, 'huge.csv')).kind, 'other')
  quiet(abs, Buffer.alloc(0)); diskFiles(ctx).reconcile(ref) // caught between being emptied and written
  quiet(abs, Buffer.from('a,b\n1,2\n'))
  const row = await adoptDelivered(ctx, a, 'huge.csv')
  assert.deepEqual([row.id, row.kind, row.text], [up.id, 'csv', 'a,b\n1,2\n'])
  assert.equal(versions(ctx).get(`${row.id}:${row.version}`)?.text, 'a,b\n1,2\n')
  quiet(path.join(dir, 'raw.zip'), Buffer.from([80, 75, 0, 1])); diskFiles(ctx).reconcile(ref)
  quiet(path.join(dir, 'raw.zip'), Buffer.from('not zipped')); diskFiles(ctx).reconcile(ref)
  assert.equal(files(ctx).byPath(ref, 'raw.zip')!.kind, 'other', 'only a name that says text')
}))

test('duplicate and move: a stored file whose copy in the folder is newer is copied and moved as it is now', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const b = ctx.agents.create({ name: 'Second' }).id, there: OwnerRef = { id: b, shared: false }, edited = Buffer.concat([hello(), Buffer.from('% edited')])
  diskFiles(ctx).ensure(there)
  ctx.agents.setStatus(a, 'working') // mid-turn: the folder is not looked at until the turn ends
  const cases: [string, Buffer, Buffer, string][] = [['data.csv', csvOf('1'), csvOf('2'), 'other'], ['cut.csv', csvOf('1'), Buffer.from('a,b\n1,2\n'), 'csv'], ['report.pdf', hello(), edited, 'pdf']]
  for (const [name, original, now, kind] of cases) {
    const up = await upload(app, a, name, original), copyName = name.replace('.', ' copy.')
    quiet(path.join(dir, name), now)
    const r = await post(app, `/api/files/${up.id}/duplicate`)
    assert.equal(r.status, 200, await r.clone().text())
    const copy = (await r.json()) as BotFile
    assert.deepEqual([copy.path, copy.version, copy.size, copy.source], [copyName, 1, now.length, 'unknown-source'])
    await until(() => files(ctx).get(copy.id)!.kind === kind, `${name}: the copy opens as ${kind}`)
    assert.ok(fileBytes(ctx, files(ctx).get(copy.id)!)?.equals(now), `${name}: the copy has the new content`)
    assert.ok((await bytesAt(app, up.id)).equals(now))
    if (name === 'cut.csv') quiet(path.join(filesDir(ctx.cfg.dataRoot, there), name), Buffer.from('already there')) // not in the index yet
    const moved = name === 'cut.csv' ? files(ctx).put({ ...files(ctx).get(up.id)!, agentId: b }) : transferFile(ctx, up.id, there)
    assert.equal(moved.path, name === 'cut.csv' ? 'cut (moved).csv' : name)
    diskFiles(ctx).reconcile(there); diskFiles(ctx).reconcile(ref)
    assert.ok((await bytesAt(app, up.id)).equals(now), `${name}: moved with its new content`)
    assert.deepEqual([files(ctx).byPath(ref, name), fs.existsSync(path.join(dir, name))], [undefined, false], 'nothing is left behind')
    if (name === 'cut.csv') assert.equal(fs.readFileSync(path.join(filesDir(ctx.cfg.dataRoot, there), name), 'utf8'), 'already there')
  }
  // up to date: a second row on the same original, as before
  const same = await upload(app, a, 'same.csv', csvOf('3'))
  const dup = (await (await post(app, `/api/files/${same.id}/duplicate`)).json()) as BotFile
  assert.deepEqual([dup.kind, dup.blobId], ['csv', same.blobId])
  // a move never lands on a file the index does not know yet
  quiet(path.join(dir, 'taken.csv'), Buffer.from('x,y\n'))
  quiet(path.join(dir, 'same.csv'), csvOf('3'))
  assert.throws(() => files(ctx).move(same.id, 'taken.csv'), /already exists/)
  assert.equal(fs.readFileSync(path.join(dir, 'taken.csv'), 'utf8'), 'x,y\n')
}))

test('a stored file that is new to the Library wins over one of that name the Bot\'s shell just wrote, and that one is in the Trash', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const mine = Buffer.concat([hello(), Buffer.from('% mine')]), draft = Buffer.concat([hello(), Buffer.from('% draft')]), zip = (s: string) => Buffer.concat([Buffer.from([80, 75, 3, 4, 0]), Buffer.from(s)])
  const save = async (name: string, bytes: Buffer) => { // an attachment, then "Add to Files"
    const f = new FormData()
    f.set('agentId', a); f.set('file', new File([new Uint8Array(bytes)], name))
    const att = (await (await app.request('/api/attachments', { method: 'POST', headers: A, body: f })).json()) as { id: string }
    const r = await post(app, `/api/attachments/${att.id}/save`)
    assert.equal(r.status, 200, await r.clone().text())
    return (await r.json()) as BotFile
  }
  ctx.agents.setStatus(a, 'working') // mid-turn: the folder is not looked at until the turn ends
  const up = (n: string, b: Buffer) => upload(app, a, n, b), deliver = (n: string, b: Buffer) => storeDelivered(ctx, a, n, b, { source: 'web' })
  const cases: [string, string, Buffer, Buffer, string, (n: string, b: Buffer) => Promise<BotFile>][] = [
    ['uploaded.pdf', 'uploaded.pdf', draft, mine, 'unknown-source', up],
    ['spelled.pdf', 'Spelled.PDF', draft, mine, 'unknown-source', up],
    ['long.csv', 'long.csv', Buffer.from('a,b\n1,2\n'), csvOf('1'), 'unknown-source', up],
    ['clip.mp4', 'clip.mp4', mp4('draft'), mp4('mine'), 'unknown-source', up],
    ['saved.pdf', 'saved.pdf', draft, mine, 'unknown-source', save],
    ['final.pdf', 'final.pdf', draft, mine, 'web', deliver],
    ['photos.zip', 'photos.zip', zip('draft'), zip('mine'), 'web', deliver],
  ]
  for (const [name, spelled, theirs, bytes, source, store] of cases) {
    quiet(path.join(dir, spelled), theirs)
    const row = await store(name, bytes)
    for (const _ of [1, 2]) {
      assert.ok((await bytesAt(app, row.id)).equals(bytes), `${name}: what was stored is what opens`)
      diskFiles(ctx).reconcile(ref, { author: 'bot', source: 'web' }); sweep(ctx) // the turn ends
      assert.deepEqual([files(ctx).get(row.id)!.version, diskFiles(ctx).stale(row.id)], [1, false], name)
    }
    const kept = trashed(ctx, ref).filter((t) => t.path === spelled)
    assert.ok(kept.length === 1 && kept[0]!.bytes.equals(theirs), `${name}: the other file is in the Trash`)
    const back = diskFiles(ctx).restore(ref, kept[0]!.tid)
    assert.equal(back.source, source, name)
    assert.ok(fs.readFileSync(path.join(dir, back.path!)).equals(theirs))
    files(ctx).purge(back.id); files(ctx).purge(row.id)
  }
  for (const store of [up, deliver]) { // the very same bytes: that file is simply its copy in the folder
    const name = store === up ? 'same.pdf' : 'Same too.pdf', abs = path.join(dir, name)
    quiet(abs, mine)
    const before = mark(abs), had = diskFiles(ctx).trash(ref).length, row = await store(name, mine)
    diskFiles(ctx).reconcile(ref, { author: 'bot', source: 'web' })
    assert.deepEqual([mark(abs), diskFiles(ctx).trash(ref).length], [before, had])
    assert.deepEqual(files(ctx).meta(a).filter((f) => f.path === name).map((f) => [f.id, f.version, f.blobId]), [[row.id, 1, row.blobId]])
    assert.equal(diskFiles(ctx).stale(row.id), false)
  }
}))

test('rename, move and duplicate: a stored file with no copy in the folder never takes a name the folder holds a file under that nobody read yet', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const b = ctx.agents.create({ name: 'Second' }).id, there: OwnerRef = { id: b, shared: false }, theirs = Buffer.concat([hello(), Buffer.from('% theirs')])
  diskFiles(ctx).ensure(there)
  for (const id of [a, b]) ctx.agents.setStatus(id, 'working')
  const up = await upload(app, a, 'report.pdf', hello()), other = filesDir(ctx.cfg.dataRoot, there)
  for (const n of ['final.pdf', 'report copy.pdf']) quiet(path.join(dir, n), theirs)
  quiet(path.join(other, 'report.pdf'), theirs)
  for (const name of ['final.pdf', 'Final.pdf']) {
    const r = await post(app, `/api/files/${up.id}/rename`, { name })
    assert.equal(r.status, 400)
    assert.match(((await r.json()) as { error: string }).error, /already exists/)
  }
  const copy = (await (await post(app, `/api/files/${up.id}/duplicate`)).json()) as BotFile
  assert.equal(copy.path, 'report copy 2.pdf')
  assert.throws(() => transferFile(ctx, up.id, there), /already exists/)
  assert.deepEqual([files(ctx).get(up.id)!.agentId, files(ctx).get(up.id)!.path], [a, 'report.pdf'], 'a refused move leaves it where it was')
  assert.equal(transferFile(ctx, copy.id, there).path, 'report copy 2.pdf')
  assert.equal(files(ctx).put({ ...files(ctx).get(up.id)!, agentId: b }).path, 'report (moved).pdf')
  for (const r of [ref, there]) diskFiles(ctx).reconcile(r)
  for (const id of [up.id, copy.id]) assert.ok((await bytesAt(app, id)).equals(hello()))
  for (const f of [path.join(dir, 'final.pdf'), path.join(dir, 'report copy.pdf'), path.join(other, 'report.pdf')]) assert.ok(fs.readFileSync(f).equals(theirs), f)
  assert.deepEqual([ref, there].flatMap((r) => diskFiles(ctx).trash(r)), [])
  assert.equal(files(ctx).move(up.id, 'Report (Moved).pdf').path, 'Report (Moved).pdf', 'only the case changes: still allowed')
}))

test('versions: a Word file replaced by one too big to store, which then leaves the folder, is back on its last saved original', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'memo.docx'), up = await upload(app, a, 'memo.docx', docx())
  const second = docx({ 'docProps/app.xml': '<x/>' })
  const saved = await app.request(`/api/files/${up.id}/office?baseVersion=${up.version}`, { method: 'PUT', headers: A, body: new Uint8Array(second) })
  assert.equal(saved.status, 200, await saved.clone().text())
  const was = files(ctx).get(up.id)!, rows = versions(ctx).list(up.id).map((v) => v.id)
  for (const how of ['delivered', 'read']) {
    sparse(abs)
    if (how === 'delivered') await adoptDelivered(ctx, a, 'memo.docx', { source: 'web' }); else diskFiles(ctx).reconcile(ref)
    const big = files(ctx).get(up.id)!
    assert.deepEqual([big.kind, big.blobId], ['other', undefined])
    fs.rmSync(abs)
    diskFiles(ctx).reconcile(ref); sweep(ctx)
    const now = files(ctx).get(up.id)!
    assert.deepEqual([now.kind, now.blobId, now.size, now.mediaType, now.text, now.path], ['docx', was.blobId, was.size, was.mediaType, was.text, 'memo.docx'], how)
    assert.ok(now.version > big.version)
    assert.equal(now.source, 'web', 'a file never gets cleaner')
    assert.deepEqual(versions(ctx).list(up.id).map((v) => v.id), rows)
    assert.ok((await bytesAt(app, up.id)).equals(second))
    diskFiles(ctx).reconcile(ref)
    assert.equal(files(ctx).get(up.id)!.version, now.version, 'and it stays there')
  }
  const r = await post(app, `/api/files/${up.id}/restore`, { version: up.version })
  assert.equal(r.status, 200, await r.clone().text())
  sparse(path.join(dir, 'plain.zip')); diskFiles(ctx).reconcile(ref)
  const forged = path.join(dir, '.history', 'plain.zip') // the box can write there
  fs.mkdirSync(forged, { recursive: true }); fs.writeFileSync(path.join(forged, 'meta.json'), JSON.stringify({ 1: null, 2: { x: { blobId: '../../secret' } }, 3: { x: { blobId: '0'.repeat(64) } }, 4: 'x' }))
  fs.rmSync(path.join(dir, 'plain.zip')); diskFiles(ctx).reconcile(ref)
  assert.equal(files(ctx).byPath(ref, 'plain.zip'), undefined, 'one that never had an original is gone, as before')
}))

test('versions: an upload that was never edited is kept as a version when a file too big to store takes its name, and is back when that one leaves the folder', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  for (const [name, bytes, kind] of [['report.pdf', hello(), 'pdf'], ['memo.docx', docx(), 'docx'], ['data.csv', csvOf('1'), 'csv']] as const) {
    const abs = path.join(dir, name), up = await upload(app, a, name, bytes)
    assert.equal(versions(ctx).list(up.id).some((v) => (v as { blobId?: string }).blobId), false, 'an upload has no saved original of its own')
    const was = files(ctx).get(up.id)!
    for (const round of [1, 2]) {
      sparse(abs); diskFiles(ctx).reconcile(ref, { author: 'bot' }); sweep(ctx)
      assert.deepEqual([files(ctx).get(up.id)!.kind, files(ctx).get(up.id)!.blobId], ['other', undefined])
      assert.deepEqual(versions(ctx).list(up.id).map((v) => [v.version, (v as { blobId?: string }).blobId]), [[up.version, up.blobId]], `${name}: kept once, in round ${round}`)
      fs.rmSync(abs); diskFiles(ctx).reconcile(ref); sweep(ctx)
      const now = files(ctx).get(up.id)!
      assert.deepEqual([now.kind, now.blobId, now.size, now.pages, now.text], [kind, up.blobId, bytes.length, was.pages, was.text], name)
      assert.ok((await bytesAt(app, up.id)).equals(bytes))
    }
    sparse(abs); diskFiles(ctx).reconcile(ref); sweep(ctx) // and while the big one is still there, the owner can take the upload back
    const r = await post(app, `/api/files/${up.id}/restore`, { version: up.version })
    assert.equal(r.status, 200, await r.clone().text())
    diskFiles(ctx).reconcile(ref); sweep(ctx)
    assert.deepEqual([files(ctx).get(up.id)!.kind, (await bytesAt(app, up.id)).equals(bytes)], [kind, true])
  }
  assert.deepEqual(diskFiles(ctx).trash(ref).map((t) => [t.path, t.size]).sort(), [['data.csv', READ_LIMIT + 1], ['memo.docx', READ_LIMIT + 1], ['report.pdf', READ_LIMIT + 1]])
}))

test('versions: a long table that was uploaded can still be restored after a too big one and then a short one took its name', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'data.csv'), up = await upload(app, a, 'data.csv', csvOf('1'))
  sparse(abs); diskFiles(ctx).reconcile(ref)
  quiet(abs, Buffer.from('a,b\n1,2\n')); diskFiles(ctx).reconcile(ref); sweep(ctx)
  assert.deepEqual([files(ctx).get(up.id)!.kind, files(ctx).get(up.id)!.text], ['csv', 'a,b\n1,2\n'])
  for (const learned of [true, false]) { // also while the short one is in the Trash, and for an index from before it kept what a history holds
    assert.ok(deleteFile(ctx, up.id))
    if (!learned) forget(ctx)
    sweep(ctx)
    diskFiles(ctx).restore(ref, up.id)
  }
  const r = await post(app, `/api/files/${up.id}/restore`, { version: up.version })
  assert.equal(r.status, 200, await r.clone().text())
  sweep(ctx)
  assert.ok((await bytesAt(app, up.id)).equals(csvOf('1')))
  assert.deepEqual(trashed(ctx, ref).map((t) => String(t.bytes)), ['a,b\n1,2\n'], 'the short one is in the Trash')
}))

test('an empty copy a failed command left in the folder never stands in for the stored original: not in a backup, a copy or a web page', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'report.pdf')
  quiet(abs, hello())
  const row = await adoptDelivered(ctx, a, 'report.pdf')
  const c = { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's', mSessionId: 's' }, turn: { sources: new Set() } } as unknown as ToolCtx
  quiet(abs, Buffer.alloc(0))
  for (const when of ['before the folder is read', 'after']) {
    const f = files(ctx).get(row.id)!
    assert.equal(diskFiles(ctx).freshBytes(row.id), undefined, when)
    for (const got of [fileBytes(ctx, f)!, libraryBytes(ctx, f), fs.readFileSync(stage(c, f)), await bytesAt(app, row.id)]) assert.ok(got.equals(hello()), when)
    diskFiles(ctx).reconcile(ref)
  }
  assert.equal(fs.statSync(abs).size, 0, 'the copy in the folder is only read')
}))

test('a stored PDF over the size that is read whole keeps its original when its copy in the folder is only touched', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'v.pdf'), big = Buffer.alloc(READ_LIMIT + 1_048_577, 7)
  hello().copy(big)
  quiet(abs, hello()); await adoptDelivered(ctx, a, 'v.pdf')
  const up = await upload(app, a, 'v.pdf', big)
  assert.deepEqual([up.kind, fs.statSync(abs).size], ['pdf', big.length])
  fs.utimesSync(abs, OLD, OLD)
  assert.equal(diskFiles(ctx).newer(up.id), false)
  diskFiles(ctx).reconcile(ref)
  const now = files(ctx).get(up.id)!
  assert.deepEqual([now.kind, now.blobId, now.version, diskFiles(ctx).stale(up.id)], ['pdf', up.blobId, up.version, false])
  const next = Buffer.from(big); next[next.length - 1] = 8 // as long as before, other bytes
  await upload(app, a, 'v.pdf', next)
  assert.equal(diskFiles(ctx).trash(ref).length, 0, 'a copy that was only touched is not kept as if it were a change')
  quiet(abs, big); diskFiles(ctx).reconcile(ref)
  const changed = files(ctx).get(up.id)!
  assert.deepEqual([changed.kind, changed.blobId, changed.size], ['other', undefined, big.length], 'a real change is taken')
}))

const asRoot = process.getuid?.() === 0 // no folder is closed to root
for (const [what, block, known, rounds = [true, false]] of [
  ['its history cannot be opened', (dir) => { fs.chmodSync(path.join(dir, '.history'), 0); return () => fs.chmodSync(path.join(dir, '.history'), 0o755) }],
  ['its folder cannot be entered', (dir) => { fs.chmodSync(dir, 0o644); return () => fs.chmodSync(dir, 0o755) }],
  ['the list of its versions cannot be read', (dir) => { const f = path.join(dir, '.history', 'memo.docx', 'meta.json'); fs.chmodSync(f, 0); return () => fs.chmodSync(f, 0o644) }],
  ['the list of its versions is cut short', (dir) => { const f = path.join(dir, '.history', 'memo.docx', 'meta.json'), b = fs.readFileSync(f); fs.writeFileSync(f, b.subarray(0, 20)); return () => fs.writeFileSync(f, b) }, true, [true]], // (one nobody read before it was damaged: see the test below)
  ['its folder is away', (dir) => { fs.renameSync(dir, `${dir}-away`); return () => { fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(`${dir}-away`, dir) } }],
  ['a file sits where a history folder belongs', (dir) => { fs.rmSync(path.join(dir, '.history', 'sub'), { recursive: true, force: true }); fs.writeFileSync(path.join(dir, '.history', 'sub'), 'x'); return () => fs.rmSync(path.join(dir, '.history', 'sub')) }, true],
] as [string, (dir: string) => () => void, boolean?, boolean[]?][]) {
  test(`one Bot's folder never stops the rest of the server, and no original is lost over it: ${what}`, { skip: asRoot && /cannot be/.test(what), timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
    const b = ctx.agents.create({ name: 'Second' }).id, dir = filesDir(ctx.cfg.dataRoot, { id: b, shared: false }), root = ctx.cfg.dataRoot
    createFile(ctx, b, 'sub/x.md', 'x', 'agent')
    const memo = await savedTwice(ctx, app, b), gone: string[] = []
    ctx.hub.subscribe((ch, p) => { if (ch === 'canvas' && (p as { type: string }).type === 'deleted') gone.push((p as { id: string }).id) })
    for (const learned of rounds) {
      const note = createFile(ctx, a, `note ${learned}.md`, 'x', 'owner')
      await upload(app, a, 'report.pdf', hello())
      const junk = putBlob(root, Buffer.from(`nobody has this ${learned}`))
      if (!learned) forget(ctx)
      const undo = block(dir)
      try {
        const r = await post(app, `/api/files/${note.id}`, undefined, 'DELETE')
        assert.equal(r.status, 200, await r.clone().text())
        assert.ok(gone.includes(note.id), 'the app hears that it is gone')
        await upload(app, a, 'report.pdf', Buffer.concat([hello(), Buffer.from(`% again ${learned}`)]))
        expire(ctx)
        assert.ok(readBlob(root, memo.first), 'the first original is still there')
        assert.equal(!readBlob(root, junk), learned || !!known, 'nothing is removed while it cannot be told what is still needed')
      } finally { undo() }
      sweep(ctx)
      assert.deepEqual([!!readBlob(root, junk), !!readBlob(root, memo.first)], [false, true], 'cleaned up once it can be read again')
    }
    const r = await post(app, `/api/files/${memo.id}/restore`, { version: memo.version })
    assert.equal(r.status, 200, await r.clone().text())
    assert.ok((await bytesAt(app, memo.id)).equals(docx()))
  }))
}

test('an upload whose name a file too big to store took is not lost when the folder is away for a moment', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const up = await upload(app, a, 'report.pdf', hello())
  sparse(path.join(dir, 'report.pdf')); diskFiles(ctx).reconcile(ref); sweep(ctx)
  for (const learned of [true, false]) {
    if (!learned) forget(ctx)
    fs.renameSync(dir, `${dir}-away`)
    expire(ctx)
    const started = new FileStore(ctx).versionBlobs() // a server that starts while it is away
    fs.renameSync(`${dir}-away`, dir)
    assert.ok(readBlob(ctx.cfg.dataRoot, up.blobId!))
    assert.deepEqual(started, learned ? [up.blobId] : undefined, 'the index knows it by itself, or that it cannot be told yet')
  }
  assert.ok(!('held' in files(ctx).get(up.id)!), 'and keeps it to itself')
  const r = await post(app, `/api/files/${up.id}/restore`, { version: up.version })
  assert.equal(r.status, 200, await r.clone().text())
  assert.ok((await bytesAt(app, up.id)).equals(hello()))
}))

test('versions: one whose original is no longer stored is refused, and the file that is there stays', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const up = await upload(app, a, 'report.pdf', hello()), abs = path.join(dir, 'report.pdf')
  sparse(abs); diskFiles(ctx).reconcile(ref)
  fs.rmSync(path.join(ctx.cfg.dataRoot, 'blobs', up.blobId!))
  const before = mark(abs), r = await post(app, `/api/files/${up.id}/restore`, { version: up.version })
  assert.equal(r.status, 410)
  assert.match(((await r.json()) as { error: string }).error, /no longer stored/)
  assert.deepEqual([mark(abs), files(ctx).get(up.id)!.blobId, diskFiles(ctx).trash(ref).length], [before, undefined, 0])
}))

test('deleting a folder, a crew or a source of many files looks for unused originals once, and never reads a history twice', () => withCtx(async ({ ctx, a, app }) => {
  for (let i = 0; i < 12; i++) createFile(ctx, a, `many/n${i}.md`, `${i}`, 'owner')
  for (let i = 0; i < 12; i++) createFile(ctx, a, `web/n${i}.md`, `${i}`, 'agent', 'web')
  const crew = (await (await post(app, '/api/crews', { name: 'Readers' })).json()) as { id: string }
  for (let i = 0; i < 3; i++) createFile(ctx, crew.id, `n${i}.md`, `${i}`, 'owner', undefined, 'crew')
  sweep(ctx)
  const blobs = path.join(ctx.cfg.dataRoot, 'blobs'), dirs = mock.method(fs, 'readdirSync'), opened = mock.method(fs, 'openSync')
  try {
    const sweeps = () => dirs.mock.calls.filter((c) => c.arguments[0] === blobs).length
    const r = await app.request(`/api/files/folder?agentId=${a}&path=many`, { method: 'DELETE', headers: A })
    assert.deepEqual([r.status, ((await r.json()) as { removed: number }).removed, sweeps()], [200, 12, 1])
    assert.equal(ctx.plugins.get('files')!.purgeSource!(ctx, 'web'), 12)
    assert.equal(sweeps(), 2)
    const d = await app.request(`/api/crews/${crew.id}?files=delete`, { method: 'DELETE', headers: A })
    assert.deepEqual([d.status, ((await d.json()) as { deletedFiles: number }).deletedFiles, sweeps()], [200, 3, 3])
    assert.deepEqual(opened.mock.calls.map((c) => String(c.arguments[0])).filter((f) => f.endsWith('meta.json')), [])
  } finally { mock.restoreAll() }
}))

test('versions: an upload survives a file too big to store whose name differs only in case', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const up = await upload(app, a, 'Report.pdf', hello()), abs = path.join(dir, 'report.pdf')
  sparse(abs)
  for (const round of [1, 2, 3]) {
    diskFiles(ctx).reconcile(ref); if (round === 3) forget(ctx)
    sweep(ctx)
    assert.deepEqual(originals(ctx, up.id), [[up.version, up.blobId]], `listed in round ${round}`)
    assert.ok(readBlob(ctx.cfg.dataRoot, up.blobId!), `stored in round ${round}`)
  }
  fs.rmSync(abs); diskFiles(ctx).reconcile(ref); sweep(ctx)
  assert.equal(files(ctx).get(up.id)!.kind, 'pdf')
  assert.ok((await bytesAt(app, up.id)).equals(hello()))
}))

test('versions: a note whose name changes only in case on disk keeps its versions, there and back', () => withCtx(async ({ ctx, a, ref, dir }) => {
  const f = createFile(ctx, a, 'Docs/Plan.md', 'one', 'owner')
  writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'two' }, 'owner')
  const texts = () => versions(ctx).list(f.id).map((v) => versions(ctx).get(v.id)!.text)
  let at = 'Docs/Plan.md'
  for (const to of ['docs/plan.md', 'Docs/Plan.md', 'docs/plan.md']) {
    fs.renameSync(path.join(dir, path.dirname(at)), path.join(dir, path.dirname(to)))
    fs.renameSync(path.join(dir, path.dirname(to), path.basename(at)), path.join(dir, to))
    if (to !== 'docs/plan.md') { fs.mkdirSync(path.join(dir, '.history', to), { recursive: true }); fs.writeFileSync(path.join(dir, '.history', to, '9'), 'left by an earlier rename') }
    diskFiles(ctx).reconcile(ref)
    assert.deepEqual([files(ctx).get(f.id)!.path, texts()], [to, ['one', 'two']])
    at = to
  }
}))

test('versions: a long table that was uploaded is back when a short one that took its name grows long again and then leaves the folder', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'data.csv'), up = await upload(app, a, 'data.csv', csvOf('1'))
  sparse(abs); diskFiles(ctx).reconcile(ref)
  quiet(abs, Buffer.from('a,b\n1,2\n')); diskFiles(ctx).reconcile(ref)
  quiet(abs, csvOf('9')); diskFiles(ctx).reconcile(ref); sweep(ctx)
  fs.rmSync(abs); diskFiles(ctx).reconcile(ref); sweep(ctx)
  const now = files(ctx).get(up.id)
  assert.deepEqual([now?.kind, now?.blobId, now?.size], ['csv', up.blobId, up.size])
  assert.ok((await bytesAt(app, up.id)).equals(csvOf('1')))
  assert.ok(versions(ctx).list(up.id).some((v) => versions(ctx).get(v.id)!.text === 'a,b\n1,2\n'), 'the short one is still a version')
}))

test('versions: a Word file that was back on its first original when a too big one took its name comes back as that one', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'memo.docx'), memo = await savedTwice(ctx, app, a)
  quiet(abs, docx()); await adoptDelivered(ctx, a, 'memo.docx')
  assert.equal(files(ctx).get(memo.id)!.blobId, memo.first)
  for (const round of [1, 2]) {
    sparse(abs); diskFiles(ctx).reconcile(ref); sweep(ctx)
    fs.rmSync(abs); diskFiles(ctx).reconcile(ref); sweep(ctx)
    assert.ok((await bytesAt(app, memo.id)).equals(docx()), `round ${round}`)
    assert.equal(originals(ctx, memo.id).length, 3, 'kept once more, not in every round')
  }
}))

test('versions: a stored file that was not what its name says comes back as the plain download it was', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'report.pdf'), page = Buffer.from('<!doctype html><title>Sign in</title>')
  quiet(abs, page)
  const row = await adoptDelivered(ctx, a, 'report.pdf')
  assert.deepEqual([row.kind, !!row.blobId], ['other', true])
  const leave = () => { sparse(abs); diskFiles(ctx).reconcile(ref); fs.rmSync(abs); diskFiles(ctx).reconcile(ref); sweep(ctx) }
  const same = async (when: string) => {
    assert.deepEqual([files(ctx).get(row.id)!.kind, files(ctx).get(row.id)!.blobId], ['other', row.blobId], when)
    assert.ok((await bytesAt(app, row.id)).equals(page), when)
  }
  leave(); await same('the too big one left')
  sparse(abs); diskFiles(ctx).reconcile(ref)
  const r = await post(app, `/api/files/${row.id}/restore`, { version: row.version })
  assert.equal(r.status, 200, await r.clone().text())
  await same('restored over the too big one')
  leave(); await same('and once more')
}))

/** A PDF uploaded, deleted and gone from the Trash too: its original. */
const deletedForGood = async (ctx: Ctx, app: ReturnType<typeof createApp>, agentId: string, tail: string) => {
  const f = await upload(app, agentId, 'secret.pdf', Buffer.concat([hello(), Buffer.from(`% ${tail}`)]))
  for (const url of [`/api/files/${f.id}`, `/api/files/trash?agentId=${agentId}`]) assert.equal((await post(app, url, undefined, 'DELETE')).status, 200)
  return () => !!readBlob(ctx.cfg.dataRoot, f.blobId!)
}

test('a list of versions that is damaged before anybody read it counts as none: it holds up nothing, and its file stays as it is', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const b = ctx.agents.create({ name: 'Second' }).id, dir = filesDir(ctx.cfg.dataRoot, { id: b, shared: false })
  const memo = await savedTwice(ctx, app, b), f = listOf(dir, 'memo.docx'), whole = fs.readFileSync(f)
  for (const [what, damaged] of [['empty', ''], ['cut short', whole.subarray(0, 20)], ['no list', '[]'], ['nothing', 'null'], ['too long to read', Buffer.alloc(8_000_001, 32)]] as const) {
    forget(ctx)
    fs.writeFileSync(f, damaged)
    const kept = await deletedForGood(ctx, app, a, what)
    assert.equal(kept(), false, `${what}: a file deleted for good is gone`)
    assert.deepEqual(versions(ctx).list(memo.id), [], `${what}: none of its versions can be shown anyway`)
    assert.ok((await bytesAt(app, memo.id)).equals(memo.second), what)
  }
  const cur = files(ctx).get(memo.id)!
  const r = await app.request(`/api/files/${memo.id}/office?baseVersion=${cur.version}`, { method: 'PUT', headers: A, body: new Uint8Array(docx()) })
  assert.equal(r.status, 200, await r.clone().text())
  assert.equal(originals(ctx, memo.id).length, 2, 'and the next save starts a new list')
}))

test('a files folder that is gone for good holds up the cleanup of the whole server for some days, not for ever, also across restarts', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, app }) => {
  const b = ctx.agents.create({ name: 'Second' }).id, bRef = { id: b, shared: false }, dir = filesDir(ctx.cfg.dataRoot, bRef), DAY = 86_400_000
  const memo = await savedTwice(ctx, app, b), index = () => JSON.parse(fs.readFileSync(indexFile(ctx.cfg.dataRoot, bRef), 'utf8')) as { closedSince?: number }
  forget(ctx)
  fs.renameSync(dir, `${dir}-away`)
  const from = Date.now(), kept = await deletedForGood(ctx, app, a, 'away')
  assert.equal(kept(), true, 'nobody can tell yet whether a version needs it')
  restart(ctx)
  expire(ctx, from + (WAIT_DAYS - 1) * DAY)
  assert.deepEqual([kept(), !!readBlob(ctx.cfg.dataRoot, memo.first)], [true, true])
  fs.renameSync(`${dir}-away`, dir) // back in time: read, and the wait is over
  sweep(ctx)
  assert.deepEqual([kept(), !!readBlob(ctx.cfg.dataRoot, memo.first), index().closedSince], [false, true, undefined])
  forget(ctx)
  fs.rmSync(dir, { recursive: true })
  const again = await deletedForGood(ctx, app, a, 'gone'), now = Date.now(), o = diskFiles(ctx).all().find((x) => x.ref.id === b)!
  o.closedSince = now - 2 * DAY; o.save() // it began two days ago
  restart(ctx)
  expire(ctx, now + (WAIT_DAYS - 3) * DAY)
  assert.equal(again(), true)
  expire(ctx, now + (WAIT_DAYS - 1) * DAY)
  assert.equal(again(), false, 'the wait is over, and no restart began it again')
  assert.ok((await bytesAt(app, memo.id)).equals(memo.second), 'what is there now stays')
  fs.renameSync(path.dirname(dir), `${path.dirname(dir)}-away`) // with its index
  diskFiles(ctx).all().find((o) => o.ref.id === b)!.closedSince = undefined
  sweep(ctx)
  assert.equal(fs.existsSync(path.dirname(dir)), false, 'and no other folder is made where one is away')
}))

test('the index stays small and is always read whole, whatever the Bot writes into the hidden history: a file from the web stays one', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir }) => {
  const rows = (id: (i: number) => string, key: (i: number) => string) => Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [key(i), { x: { blobId: id(i) } }]))
  const hex = (i: number) => i.toString(16).padStart(64, '0'), index = indexFile(ctx.cfg.dataRoot, ref)
  createFile(ctx, a, 'page.md', 'from a page', 'agent', 'web')
  const known = [createFile(ctx, a, 'a.md', 'a', 'owner'), createFile(ctx, a, 'b.md', 'b', 'owner')]
  const forge = (name: string, list: object) => { fs.mkdirSync(path.dirname(listOf(dir, name)), { recursive: true }); fs.writeFileSync(listOf(dir, name), JSON.stringify(list)) }
  const held = () => (JSON.parse(fs.readFileSync(index, 'utf8')) as { entries: { path: string; held?: object }[] }).entries.map((e) => [e.path, Object.values(e.held ?? {}).length]).sort()
  const check = (when: string, want: [string, number][], max = 20_000) => {
    restart(ctx)
    assert.deepEqual(held(), want, when)
    assert.ok(fs.statSync(index).size < max, `${when}: ${fs.statSync(index).size} bytes`)
    assert.deepEqual([files(ctx).byPath(ref, 'page.md')?.source, files(ctx).get(known[0]!.id)?.path], ['web', 'a.md'], when)
    assert.deepEqual(fs.readdirSync(path.dirname(index)).filter((n) => n.includes('.bad-')), [], when)
  }
  const noVersion = rows(() => 'z'.repeat(64), (i) => `x${i}`), badId = rows(() => 'z'.repeat(64), (i) => `${i + 1}`), many = rows(hex, (i) => `${i + 1}`)
  for (const [i, f] of known.entries()) { forge(f.path!, i ? badId : noVersion); quiet(path.join(dir, f.path!), Buffer.from(`${f.path} changed`)) }
  diskFiles(ctx).reconcile(ref)
  check('files whose list changed', [['a.md', 0], ['b.md', 0], ['page.md', 0]])
  forge('a.md', many); forge('b.md', noVersion); forge('c.bin', many); forge('d.bin', badId); forge('e.md', { 999999999: { x: { blobId: 'z' } } })
  forget(ctx); sweep(ctx) // an index from before it kept what a history holds
  for (const n of ['c.bin', 'd.bin']) quiet(path.join(dir, n), Buffer.from([0, 1])) // and new files that find a list there
  quiet(path.join(dir, 'e.md'), Buffer.from('e'))
  diskFiles(ctx).reconcile(ref)
  const e = files(ctx).byPath(ref, 'e.md')!
  assert.deepEqual([e.version, versions(ctx).get(`${e.id}:1`)?.text], [1, 'e'], 'a number no file gets to is not counted on from')
  check('lists read for the first time', [['a.md', KEEP_VERSIONS], ['b.md', 0], ['c.bin', KEEP_VERSIONS], ['d.bin', 0], ['e.md', 0], ['page.md', 0]])
  fs.writeFileSync(index, JSON.stringify({ ...JSON.parse(fs.readFileSync(index, 'utf8')), pad: 'x'.repeat(9_000_000) })) // long in some other way (a Trash of very many files)
  check('a long index', [['a.md', KEEP_VERSIONS], ['b.md', 0], ['c.bin', KEEP_VERSIONS], ['d.bin', 0], ['e.md', 0], ['page.md', 0]], Infinity)
}))

test('versions: a damaged index loses no original: the versions of a file adopted again can all be restored, and new ones do not take their place', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  quiet(path.join(dir, 'memo.docx'), docx())
  const row = await adoptDelivered(ctx, a, 'memo.docx'), second = docx({ 'docProps/app.xml': '<x/>' })
  const saved = await app.request(`/api/files/${row.id}/office?baseVersion=${row.version}`, { method: 'PUT', headers: A, body: new Uint8Array(second) })
  assert.equal(saved.status, 200, await saved.clone().text())
  quiet(path.join(dir, 'plan.md'), Buffer.from('one')); diskFiles(ctx).reconcile(ref)
  quiet(path.join(dir, 'plan.md'), Buffer.from('one two')); diskFiles(ctx).reconcile(ref)
  const before = originals(ctx, row.id), index = indexFile(ctx.cfg.dataRoot, ref)
  assert.equal(before.length, 2)
  fs.writeFileSync(index, fs.readFileSync(index).subarray(0, 100))
  restart(ctx)
  await until(() => files(ctx).byPath(ref, 'memo.docx')?.kind === 'docx', 'the file is read again')
  const memo = files(ctx).byPath(ref, 'memo.docx')!, plan = files(ctx).byPath(ref, 'plan.md')!
  assert.notEqual(memo.id, row.id)
  assert.deepEqual(originals(ctx, memo.id), before)
  for (const [i, bytes] of [docx(), second, docx()].entries()) {
    const r = await post(app, `/api/files/${memo.id}/restore`, { version: before[i % 2]![0] })
    assert.equal(r.status, 200, await r.clone().text())
    sweep(ctx)
    assert.ok((await bytesAt(app, memo.id)).equals(bytes), `restore ${i + 1}`)
  }
  assert.deepEqual(originals(ctx, memo.id).slice(0, 2), before)
  assert.deepEqual(versions(ctx).list(plan.id).map((v) => [v.version, versions(ctx).get(v.id)!.text]), [[1, 'one'], [2, 'one two'], [3, 'one two']])
  assert.equal(plan.version, 3)
}))

test('versions: one saved while the folder with the earlier ones is away does not cost them their originals; one that is pruned lets go of its own', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, dir, app }) => {
  const memo = await savedTwice(ctx, app, a), before = originals(ctx, memo.id), third = docx({ 'docProps/app.xml': '<y/>' })
  fs.renameSync(dir, `${dir}-away`)
  const r = await app.request(`/api/files/${memo.id}/office?baseVersion=${files(ctx).get(memo.id)!.version}`, { method: 'PUT', headers: A, body: new Uint8Array(third) })
  assert.equal(r.status, 200, await r.clone().text())
  assert.ok(fs.existsSync(dir), 'the save made a new folder')
  fs.rmSync(dir, { recursive: true }); fs.renameSync(`${dir}-away`, dir)
  restart(ctx)
  assert.deepEqual(originals(ctx, memo.id), before)
  const back = await post(app, `/api/files/${memo.id}/restore`, { version: memo.version })
  assert.equal(back.status, 200, await back.clone().text())
  assert.ok((await bytesAt(app, memo.id)).equals(docx()))
  const at = files(ctx).get(memo.id)!.version, blobs = Array.from({ length: KEEP_VERSIONS }, (_, i) => putBlob(ctx.cfg.dataRoot, Buffer.from(`version ${i}`)))
  const save = (i: number) => versions(ctx).put({ id: '', agentId: memo.id, fileId: memo.id, version: at + 1 + i, text: 'x', name: 'memo.docx', createdAt: 1, author: 'owner', blobId: blobs[i]! })
  const stored = () => [memo.first, before[1]![1] as string, ...blobs].map((b) => !!readBlob(ctx.cfg.dataRoot, b))
  for (let i = 0; i < KEEP_VERSIONS - 1; i++) save(i)
  assert.ok(versions(ctx).del(`${memo.id}:${at + 1}`))
  save(KEEP_VERSIONS - 1)
  files(ctx).put({ ...files(ctx).get(memo.id)!, blobId: blobs[9]! }) // so only versions can still need the others
  restart(ctx)
  assert.deepEqual(stored(), [true, false, false, ...blobs.slice(1).map(() => true)], 'the oldest was pruned, and one deleted; the first original is also in the version that brought it back')
  assert.equal(originals(ctx, memo.id).length, KEEP_VERSIONS)
  for (let i = 0; i < KEEP_VERSIONS; i++) versions(ctx).put({ id: '', agentId: memo.id, fileId: memo.id, version: at + KEEP_VERSIONS + 1 + i, text: 'x', name: 'memo.docx', createdAt: 1, author: 'owner' })
  restart(ctx)
  assert.deepEqual(stored(), [false, false, ...blobs.map((_, i) => i === 9)], 'and also when the versions that pushed them out hold none')
}))

test('versions: a restore takes nothing from the hidden history that a version does not hold', () => withCtx(async ({ ctx, a, dir, app }) => {
  const memo = await savedTwice(ctx, app, a), f = listOf(dir, 'memo.docx'), whole = fs.readFileSync(f, 'utf8')
  for (const forged of [{ kind: { a: 1 } }, { kind: 'pdf' }, { kind: 'docx ' }, { id: 'x', agentId: 'x', version: 7, text: { a: 1 }, size: '1', mediaType: 2, pages: [] }]) {
    const list = JSON.parse(whole) as Record<string, { x: object }>
    Object.assign(list[memo.version]!.x, forged)
    fs.writeFileSync(f, JSON.stringify({ ...list, 3000: null, x: { x: {} } }))
    const r = await post(app, `/api/files/${memo.id}/restore`, { version: memo.version })
    assert.equal(r.status, 200, await r.clone().text())
    const now = files(ctx).get(memo.id)!
    assert.deepEqual([now.kind, now.agentId, now.blobId, typeof now.text, typeof (now.mediaType ?? ''), now.pages], ['docx', a, memo.first, 'string', 'string', undefined], JSON.stringify(forged))
    assert.ok((await bytesAt(app, memo.id)).equals(docx()))
  }
}))

test('versions: the originals of a file that went to the Trash because an upload took its name stay with it', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'data.csv'), up = await upload(app, a, 'data.csv', csvOf('1'))
  sparse(abs); diskFiles(ctx).reconcile(ref)
  quiet(abs, Buffer.from('a,b\n1,2\n')); diskFiles(ctx).reconcile(ref)
  const next = await upload(app, a, 'data.csv', csvOf('2'))
  assert.equal(next.id, up.id)
  restart(ctx)
  const [short] = trashed(ctx, ref)
  assert.equal(String(short?.bytes), 'a,b\n1,2\n')
  assert.ok(readBlob(ctx.cfg.dataRoot, up.blobId!), 'the first upload is still stored')
  assert.ok((await bytesAt(app, up.id)).equals(csvOf('2')))
  assert.ok(deleteFile(ctx, up.id)) // its name is free again
  const back = diskFiles(ctx).restore(ref, short!.tid)
  sweep(ctx)
  const r = await post(app, `/api/files/${back.id}/restore`, { version: up.version })
  assert.equal(r.status, 200, await r.clone().text())
  assert.ok((await bytesAt(app, back.id)).equals(csvOf('1')))
}))

test('an upload whose name the Bot gave to a file too big to store: the Bot is not told that the owner edited it', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const abs = path.join(dir, 'report.pdf'), up = await upload(app, a, 'report.pdf', hello())
  takeOwnerEdits(ctx, a)
  for (const [what, act] of [['written', () => sparse(abs)], ['written again', () => sparse(abs, READ_LIMIT + 9)], ['removed', () => fs.rmSync(abs)]] as const) {
    act(); diskFiles(ctx).reconcile(ref, { author: 'bot' })
    assert.equal(takeOwnerEdits(ctx, a), undefined, what)
  }
  assert.equal(files(ctx).get(up.id)!.blobId, up.blobId)
  const note = createFile(ctx, a, 'note.md', 'x', 'agent')
  quiet(path.join(dir, 'note.md'), Buffer.from('changed by hand')); diskFiles(ctx).reconcile(ref)
  assert.match(takeOwnerEdits(ctx, a)!, new RegExp(`The owner edited ${note.path}`), 'a real edit still is')
}))

test('versions: the originals stay with a file that moves to another Bot, and with one that was removed in its folder', () => withCtx(async ({ ctx, a, ref, dir, app }) => {
  const b = ctx.agents.create({ name: 'Second' }).id, there: OwnerRef = { id: b, shared: false }, root = ctx.cfg.dataRoot
  diskFiles(ctx).ensure(there)
  const memo = await savedTwice(ctx, app, a)
  transferFile(ctx, memo.id, there); sweep(ctx)
  assert.ok(readBlob(root, memo.first), 'moved')
  const r = await post(app, `/api/files/${memo.id}/restore`, { version: memo.version })
  assert.equal(r.status, 200, await r.clone().text())
  const abs = path.join(dir, 'data.csv'), up = await upload(app, a, 'data.csv', csvOf('1'))
  sparse(abs); diskFiles(ctx).reconcile(ref)
  quiet(abs, Buffer.from('a,b\n1,2\n')); diskFiles(ctx).reconcile(ref)
  fs.rmSync(abs); diskFiles(ctx).reconcile(ref); sweep(ctx)
  assert.equal(diskFiles(ctx).trash(ref).length, 1)
  assert.ok(readBlob(root, up.blobId!), 'removed in its folder: in the Trash with its versions')
}))

test('Trash: a file whose Trash folder was removed lets go of its originals when its time is up, not before and not while the files folder is away', () => withCtx(async ({ ctx, a, dir, app }) => {
  const root = ctx.cfg.dataRoot, memo = await savedTwice(ctx, app, a), later = Date.now() + (TRASH_DAYS + 1) * 86_400_000
  assert.ok(deleteFile(ctx, memo.id))
  fs.rmSync(path.join(dir, '.trash'), { recursive: true })
  const kept = (now: number): boolean => { diskFiles(ctx).sweepTrash(now); sweep(ctx); return !!readBlob(root, memo.first) }
  assert.equal(kept(Date.now()), true)
  fs.renameSync(dir, `${dir}-away`)
  assert.equal(kept(later), true)
  fs.renameSync(`${dir}-away`, dir)
  assert.equal(kept(later), false)
}))
