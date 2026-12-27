import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import { docx, hello } from '../../uploads/fixtures/make-fixtures.js'
import { fileBytes } from '../librarybackup/engine.js'
import { serial, sweep } from './attach.js'
import { A, bytesAt, csvOf, mark, mp4, post, quiet, sparse, trashed, until, upload, withCtx } from './bigfile.testutil.js'
import { adoptDelivered, storeDelivered } from './deliver.js'
import { diskFiles } from './disk.js'
import { filesDir, type OwnerRef } from './paths.js'
import { createFile, deleteFile, files, inlinedFiles, transferFile, versions, writeFile } from './tools.js'

// A stored file and an unread one in the folder that want the same name: neither is written over, and the one that gives way is in the Trash.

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
