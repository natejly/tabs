import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { putBlob, readBlob } from '../../uploads/blobs.js'
import { docx, hello } from '../../uploads/fixtures/make-fixtures.js'
import { stage } from '../boathouse-browser/upload.js'
import { fileBytes } from '../librarybackup/engine.js'
import { sweep } from './attach.js'
import { adoptDelivered, storeDelivered } from './deliver.js'
import { diskFiles } from './disk.js'
import { libraryBytes } from './export.js'
import { filesDir, type OwnerRef } from './paths.js'
import { createFile, files, versions, writeFile } from './tools.js'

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
