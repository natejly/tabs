import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mock, test } from 'node:test'
import type { ToolCtx } from '../../tools/types.js'
import { putBlob, readBlob } from '../../uploads/blobs.js'
import { docx, hello } from '../../uploads/fixtures/make-fixtures.js'
import { stage } from '../boathouse-browser/upload.js'
import { fileBytes } from '../librarybackup/engine.js'
import { expire, sweep } from './attach.js'
import { A, bytesAt, csvOf, deletedForGood, forget, listOf, mark, OLD, originals, post, quiet, READ_LIMIT, restart, savedTwice, sparse, trashed, until, upload, withCtx } from './bigfile.testutil.js'
import { adoptDelivered } from './deliver.js'
import { diskFiles, FileStore, KEEP_VERSIONS, TRASH_DAYS, WAIT_DAYS } from './disk.js'
import { libraryBytes } from './export.js'
import { filesDir, indexFile, type OwnerRef } from './paths.js'
import { createFile, deleteFile, files, takeOwnerEdits, transferFile, versions, writeFile } from './tools.js'

// What a history keeps of a stored original when a file too big to read, a damaged list or a missing folder gets in the way.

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
    for (const got of [fileBytes(ctx, f)!, libraryBytes(ctx, f), fs.readFileSync(await stage(c, f)), await bytesAt(app, row.id)]) assert.ok(got.equals(hello()), when)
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
