import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { exchanging, linkInstead, plantPairs, rightAfter } from '../../testexchange.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { putBlob } from '../../uploads/blobs.js'
import type { ToolCtx } from '../../tools/types.js'
import { dropIfEmptyJob } from '../python/tools.js'
import { attachments, content, materialize, unmaterialize, type Attachment } from './attach.js'
import { atomicWrite, diskFiles, FileStore } from './disk.js'
import { copyFileSafe, filesDir, held, indexFile, openFileSafe, readFileSafe, sameBytes } from './paths.js'
import { taintReadable } from './readable.js'
import { createFile, files, versions } from './tools.js'

// Reads, writes, moves and deletes happen in the Bot's files folder, also when a folder in it is replaced meanwhile.
const NOTE = 'made-up-note-4417'
function setup(t: TestContext): { ctx: Ctx; a: string; dir: string; other: string; root: string } {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  t.after(cleanup)
  const a = ctx.agents.ensureMain().id, ref = { id: a, shared: false }
  diskFiles(ctx).ensure(ref)
  const other = path.join(root, 'elsewhere')
  fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'a.md'), NOTE)
  return { ctx, a, dir: filesDir(ctx.cfg.dataRoot, ref), other, root }
}

test('a read never goes through a link, at the file or in a folder above it', (t) => {
  const { dir, other } = setup(t)
  fs.mkdirSync(path.join(dir, 'docs')); fs.writeFileSync(path.join(dir, 'docs/a.md'), 'mine')
  fs.symlinkSync(other, path.join(dir, 'link'))
  for (const root of [undefined, dir]) {
    assert.equal(readFileSafe(path.join(dir, 'docs/a.md'), 100, root)?.toString(), 'mine')
    assert.equal(readFileSafe(path.join(dir, 'docs/a.md'), 3, root), undefined, 'over the limit')
    assert.equal(readFileSafe(path.join(dir, 'link/a.md'), 100, root), undefined)
  }
  for (const root of [undefined, dir]) assert.equal(readFileSafe(path.join(other, 'a.md'), 100, root), undefined, 'not in the files folder')
  assert.equal(readFileSafe(path.join(other, 'a.md'), 100, other)?.toString(), NOTE, 'a folder named by the caller')
})

test('a data folder that is reached by another name works the same', (t) => {
  const { ctx, a, dir, root } = setup(t)
  fs.mkdirSync(path.join(dir, 'docs')); fs.writeFileSync(path.join(dir, 'docs/a.md'), 'mine')
  const again = path.join(root, 'again'); fs.symlinkSync(ctx.cfg.dataRoot, again)
  const d = filesDir(again, { id: a, shared: false })
  assert.equal(readFileSafe(path.join(d, 'docs/a.md'))?.toString(), 'mine')
  assert.equal(readFileSafe(path.join(d, 'docs/a.md'), 100, d)?.toString(), 'mine')
  atomicWrite(path.join(d, 'docs/b.md'), 'new', d)
  assert.equal(fs.readFileSync(path.join(dir, 'docs/b.md'), 'utf8'), 'new')
})

test('writes, moves, deletes and restores land in the files folder', (t) => {
  const { ctx, a, dir, other } = setup(t)
  assert.throws(() => atomicWrite(path.join(other, 'b.md'), 'x', dir), /outside the files folder/)
  fs.symlinkSync(other, path.join(dir, 'link'))
  assert.throws(() => atomicWrite(path.join(dir, 'link/b.md'), 'x', dir))
  assert.throws(() => held(path.join(dir, 'link/a.md'), dir, (p) => fs.rmSync(p)))
  assert.deepEqual(fs.readdirSync(other), ['a.md'])
  // and as ever: rename with history, trash, restore, delete for good
  const f = createFile(ctx, a, 'docs/one.md', 'text', 'owner'), store = diskFiles(ctx), ref = { id: a, shared: false }
  store.move(f.id, 'notes/two.md')
  assert.equal(fs.readFileSync(path.join(dir, 'notes/two.md'), 'utf8'), 'text')
  assert.ok(!fs.existsSync(path.join(dir, 'docs')), 'an emptied folder goes')
  files(ctx).del(f.id); assert.ok(!fs.existsSync(path.join(dir, 'notes')))
  store.restore(ref, store.trash(ref)[0]!.tid)
  assert.equal(files(ctx).get(f.id)!.text, 'text'); assert.equal(fs.readFileSync(path.join(dir, '.history/notes/two.md/1'), 'utf8'), 'text')
  store.purge(f.id); assert.ok(!fs.existsSync(path.join(dir, 'notes'))); assert.ok(!fs.existsSync(path.join(dir, '.history/notes')))
})

test('a folder that is replaced over and over is still the only one read, written and removed from', { skip: process.platform !== 'linux', timeout: 30_000 }, async (t) => {
  const { dir, other } = setup(t), docs = path.join(dir, 'docs')
  fs.mkdirSync(docs); fs.writeFileSync(path.join(docs, 'a.md'), 'mine'); fs.symlinkSync(other, path.join(dir, 'link'))
  const stop = await exchanging(t, dir, [['docs', 'link']])
  if (!stop) return t.skip('no python3 with renameat2 here')
  const n = { read: 0, wrote: 0, moved: 0 }
  const attempt = (k: keyof typeof n, f: () => unknown) => { try { if (f() !== undefined) n[k]++ } catch (e) { if (e instanceof assert.AssertionError) throw e } }
  try {
    for (const end = Date.now() + 1500; Date.now() < end;) {
      attempt('read', () => { const b = readFileSafe(path.join(docs, 'a.md')); if (b) assert.equal(b.toString(), 'mine'); return b })
      attempt('wrote', () => { atomicWrite(path.join(docs, 'b.md'), 'x', dir); return 1 })
      attempt('moved', () => { held(path.join(docs, 'b.md'), dir, (x) => held(path.join(dir, 'c.md'), dir, (y) => fs.renameSync(x, y))); return 1 })
      attempt('moved', () => { held(path.join(docs, 'a.md'), dir, (x) => { const s = fs.readFileSync(x); fs.rmSync(x); fs.writeFileSync(x, s) }); return 1 })
    }
  } finally { await stop() }
  assert.ok(n.read && n.wrote && n.moved, JSON.stringify(n))
  assert.deepEqual(fs.readdirSync(other), ['a.md']); assert.equal(fs.readFileSync(path.join(other, 'a.md'), 'utf8'), NOTE)
})

const linux = { skip: process.platform !== 'linux' }
const OLD = Date.now() + 40 * 86_400_000
/** Everything below `d`, to see that nothing was added or removed. */
const listing = (d: string): string[] => fs.readdirSync(d, { recursive: true }).map(String).sort()

test('the trash is emptied, swept and restored in the trash folder that was checked', linux, (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx), ref = { id: a, shared: false }
  for (const how of ['sweep', 'purge', 'delete', 'delete for good', 'restore', 'gone from the folder'] as const) for (let look = 1, more = true; more; look++) { // exchanged after the first look at it, the second, ...
    fs.rmSync(dir, { recursive: true }); fs.mkdirSync(dir); store.reconcile(ref)
    const [one, two] = [createFile(ctx, a, `one-${how}-${look}.md`, 'text', 'owner'), createFile(ctx, a, `two-${how}-${look}.md`, 'text', 'owner')]
    store.del(one.id)
    for (const id of [one.id, two.id]) { fs.mkdirSync(path.join(other, id)); fs.writeFileSync(path.join(other, id, 'data'), NOTE) } // folders elsewhere with the very names the store is about to use
    const before = listing(other)
    if (how === 'gone from the folder') fs.rmSync(path.join(dir, two.path!))
    const happened = rightAfter(t, 'lstatSync', path.join(dir, '.trash'), () => linkInstead(path.join(dir, '.trash'), other), look)
    const act = { sweep: () => store.sweepTrash(OLD), purge: () => store.purgeTrash(ref, one.id), delete: () => store.del(two.id), 'delete for good': () => store.purge(two.id), restore: () => store.restore(ref, one.id), 'gone from the folder': () => store.reconcile(ref) }[how]
    try { act() } catch { /* refused */ }
    more = happened()
    assert.ok(more || look > 1, `${how}: never looked at`)
    assert.deepEqual(listing(other), before, `${how}, look ${look}`)
    for (const id of [one.id, two.id]) assert.equal(fs.readFileSync(path.join(other, id, 'data'), 'utf8'), NOTE, `${how}, look ${look}`)
  }
})

test('one trash folder that cannot be swept does not keep the others from it', { skip: process.getuid?.() === 0 }, (t) => {
  const { ctx, a, dir } = setup(t), store = diskFiles(ctx), b = ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never).id
  for (const id of [a, b]) store.del(createFile(ctx, id, 'one.md', 'text', 'owner').id)
  fs.chmodSync(path.join(dir, '.trash'), 0o500)
  try { assert.equal(store.sweepTrash(OLD), 1) } finally { fs.chmodSync(path.join(dir, '.trash'), 0o700) }
  assert.deepEqual([store.trash({ id: a, shared: false }).length, store.trash({ id: b, shared: false }).length], [1, 0])
})

test('a copy, and what makes room for an upload, stay in the folder that was checked', linux, (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx), ref = { id: a, shared: false }, blobId = putBlob(ctx.cfg.dataRoot, Buffer.from('%PDF-1.4 made up'))
  for (const [how, watched] of [['upload', '.trash'], ['upload', '.history'], ['stored in place', '.trash'], ['copy', 'to']] as const) for (const fn of ['lstatSync', 'realpathSync'] as const) for (let look = 1, more = true; more; look++) {
    store.delByAgent(a); fs.rmSync(dir, { recursive: true }); fs.mkdirSync(dir); store.reconcile(ref); fs.mkdirSync(path.join(dir, 'to')); fs.mkdirSync(path.join(other, 'n.md'), { recursive: true }); fs.writeFileSync(path.join(other, 'n.md/1'), NOTE)
    const f = createFile(ctx, a, 'n.md', 'text', 'owner'), before = listing(other), now = fs.statSync(path.join(dir, 'n.md'))
    const happened = rightAfter(t, fn, path.join(dir, watched), () => { if (fs.existsSync(path.join(dir, watched))) linkInstead(path.join(dir, watched), other) }, look)
    try { if (how === 'copy') store.copy(f.id, 'to/m.md'); else store.put({ ...files(ctx).get(f.id)!, kind: 'pdf', blobId, text: '', version: 2 }, how === 'upload' ? undefined : now) } catch { /* refused */ }
    more = happened()
    assert.ok(more || look > 1 || fn !== 'lstatSync', `${how}, ${watched}: never looked at`)
    assert.deepEqual(listing(other), before, `${how}, ${watched}, ${fn} ${look}`); assert.equal(fs.readFileSync(path.join(other, 'n.md/1'), 'utf8'), NOTE); fs.rmSync(path.join(other, 'n.md'), { recursive: true })
  }
  // and when nothing is exchanged
  store.delByAgent(a); fs.rmSync(dir, { recursive: true }); fs.mkdirSync(dir); store.reconcile(ref); const f = createFile(ctx, a, 'n.md', 'text', 'owner')
  assert.equal(fs.readFileSync(path.join(dir, store.copy(f.id, 'to/m.md').path!), 'utf8'), 'text')
  store.put({ ...files(ctx).get(f.id)!, kind: 'pdf', blobId, text: '', version: 2 }); const [was] = store.trash(ref); assert.deepEqual([was?.path, fs.readFileSync(path.join(dir, '.trash', was!.tid, 'data'), 'utf8'), fs.existsSync(path.join(dir, '.trash', was!.tid, 'history/1'))], ['n.md', 'text', true])
  assert.throws(() => copyFileSafe(path.join(dir, 'to/m.md'), path.join(other, 'm.md'), dir), /outside the files folder/)
})

test('the server\'s own files are read too: the index, and a stored original', (t) => {
  const { ctx, a, dir } = setup(t), ref = { id: a, shared: false }, bytes = Buffer.from('%PDF-1.4 made up'), id = putBlob(ctx.cfg.dataRoot, bytes), blob = path.join(ctx.cfg.dataRoot, 'blobs', id), idx = indexFile(ctx.cfg.dataRoot, ref)
  const f = createFile(ctx, a, 'n.md', 'text', 'owner'); files(ctx).put({ ...files(ctx).get(f.id)!, source: 'web' })
  const again = new FileStore(ctx); assert.equal(again.get(f.id)?.source, 'web'); assert.deepEqual(fs.readdirSync(path.dirname(idx)).filter((n) => n.includes('.bad-')), [])
  assert.equal(openFileSafe(idx), undefined, 'not without its folder')
  fs.writeFileSync(path.join(dir, 'same.pdf'), bytes); assert.ok(fs.existsSync(blob)); assert.equal(sameBytes(path.join(dir, 'same.pdf'), blob, dir), true)
  fs.writeFileSync(path.join(dir, 'same.pdf'), '%PDF-1.4 made uq'); assert.equal(sameBytes(path.join(dir, 'same.pdf'), blob, dir), false)
})

test('old versions are removed from, and history moves in, the folder that was checked', linux, (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx)
  for (const how of ['one version', 'over the limit', 'rename', 'delete for good'] as const) for (const fn of ['lstatSync', 'readFileSync'] as const) for (let look = 1, more = true; more; look++) {
    fs.rmSync(dir, { recursive: true }); fs.mkdirSync(dir); store.reconcile({ id: a, shared: false })
    const f = createFile(ctx, a, 'docs/n.md', 'text', 'owner')
    if (how === 'over the limit') for (let v = 2; v <= 50; v++) store.versions.put({ id: `${f.id}:${v}`, agentId: f.id, fileId: f.id, version: v, text: 'x', name: 'n.md', author: 'owner', createdAt: v } as never)
    fs.mkdirSync(path.join(other, 'n.md'), { recursive: true }); fs.writeFileSync(path.join(other, 'n.md', '1'), NOTE)
    const before = listing(other), docs = path.join(dir, '.history/docs')
    const happened = rightAfter(t, fn, fn === 'lstatSync' ? path.join(docs, 'n.md') : 'open file', () => linkInstead(docs, other), look)
    const act = { 'one version': () => versions(ctx).del(`${f.id}:1`), 'over the limit': () => store.versions.put({ id: `${f.id}:51`, agentId: f.id, fileId: f.id, version: 51, text: 'x', name: 'n.md', author: 'owner', createdAt: 51 } as never), rename: () => store.move(f.id, 'docs/m.md'), 'delete for good': () => store.purge(f.id) }[how]
    try { act() } catch { /* refused */ }
    more = happened()
    assert.ok(more || look > 1 || fn !== 'lstatSync', `${how}: never looked at`)
    assert.deepEqual(listing(other), before, `${how}, ${fn} ${look}`)
  }
})

test('folders for history and attachments are made in the folder that was checked', linux, (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx), ref = { id: a, shared: false }
  const att = (id: string) => ({ id, agentId: a, name: 'x.txt', kind: 'text', size: 1, mediaType: 'text/plain', text: 'x', createdAt: 1 }) as unknown as Attachment
  for (const how of ['first version', 'rename', 'attachment'] as const) for (let look = 1, more = true; more; look++) {
    fs.rmSync(dir, { recursive: true }); fs.mkdirSync(dir); store.reconcile(ref)
    const f = createFile(ctx, a, 'n.md', 'text', 'owner'), top = path.join(dir, how === 'attachment' ? '.attachments' : '.history')
    if (how === 'attachment') assert.ok(materialize(ctx, att('first')))
    const before = listing(other)
    const happened = rightAfter(t, 'lstatSync', top, () => linkInstead(top, other), look)
    const act = { 'first version': () => createFile(ctx, a, 'docs/new.md', 'text', 'owner'), rename: () => store.move(f.id, 'docs/deep/m.md'), attachment: () => materialize(ctx, att('second')) }[how]
    try { act() } catch { /* refused */ }
    more = happened()
    assert.ok(more || look > 1, `${how}: never looked at`)
    assert.deepEqual(listing(other), before, `${how}, look ${look}`)
  }
})

test('a copy too big to wait for is finished in the folder where it began', linux, async (t) => {
  const { ctx, a, dir, other } = setup(t), copies = path.join(dir, '.attachments'), blobId = putBlob(ctx.cfg.dataRoot, Buffer.from('%PDF-1.4 made up'))
  const row = (id: string): Attachment => attachments(ctx).put({ id, agentId: a, name: 'x.pdf', kind: 'pdf', size: 65 * 1_048_576, mediaType: 'application/pdf', text: '', createdAt: 1, blobId } as never)
  const told = async (id: string): Promise<string> => JSON.stringify((await content(ctx, [row(id) as never], { documents: false })).history)
  assert.match(await told('first'), /in your computer at/); assert.equal(fs.readFileSync(path.join(copies, 'first/x.pdf'), 'utf8'), '%PDF-1.4 made up')
  fs.mkdirSync(path.join(other, 'second')); const copy = fs.promises.copyFile, before = listing(other)
  const m = t.mock.method(fs.promises, 'copyFile', async (...x: Parameters<typeof copy>) => { m.mock.restore(); linkInstead(copies, other); return copy(...x) })
  await told('second'); assert.ok(fs.lstatSync(copies).isSymbolicLink(), 'exchanged'); assert.deepEqual(listing(other), before)
  assert.deepEqual(fs.readdirSync(path.join(`${copies}-was`, 'second')), ['x.pdf'])
  assert.match(await told('third'), /in your computer at/); assert.ok(!fs.lstatSync(copies).isSymbolicLink(), 'the link went, not what it leads to'); assert.deepEqual(listing(other), before)
})

test('a new original replaces its copy in the folder that was checked', linux, (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx), ref = { id: a, shared: false }, to = path.join(dir, 'to'), pdf = (n: number): Buffer => Buffer.from(`%PDF-1.4 made up ${n}`), [one, two] = [1, 2].map((n) => putBlob(ctx.cfg.dataRoot, pdf(n)))
  const again = (): string => {
    store.delByAgent(a); fs.rmSync(dir, { recursive: true }); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'n.pdf'), pdf(1)); store.reconcile(ref); const f = files(ctx).list(a)[0]!
    store.put({ ...f, kind: 'pdf', blobId: one!, text: '' }, fs.statSync(path.join(to, 'n.pdf'))); return f.id
  }
  const replace = (id: string): unknown => store.put({ ...files(ctx).get(id)!, blobId: two!, version: 2 })
  replace(again()); assert.deepEqual(fs.readFileSync(path.join(to, 'n.pdf')), pdf(2)); assert.deepEqual(fs.readdirSync(to), ['n.pdf'])
  for (let look = 1, more = true; more; look++) {
    const id = again(); fs.writeFileSync(path.join(other, 'n.pdf'), NOTE); const before = listing(other)
    const happened = rightAfter(t, 'lstatSync', path.join(to, 'n.pdf'), () => linkInstead(to, other), look)
    try { replace(id) } catch { /* refused */ }
    more = happened(); assert.ok(more || look > 1, 'never looked at')
    assert.deepEqual(listing(other), before, `look ${look}`); assert.equal(fs.readFileSync(path.join(other, 'n.pdf'), 'utf8'), NOTE)
  }
})

test('a file deleted for good takes its history, and nothing its history can be made to lead to', { ...linux, timeout: 60_000 }, async (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx), h = path.join(dir, '.history')
  fs.mkdirSync(path.join(other, 'photos')); fs.writeFileSync(path.join(other, 'photos/a.jpg'), NOTE)
  fs.mkdirSync(path.join(h, 'n.md'), { recursive: true })
  const pairs = plantPairs(h, path.join(h, 'n.md/old'), other)
  const stop = await exchanging(t, h, pairs)
  if (!stop) return t.skip('no python3 with renameat2 here')
  let n = 0
  try {
    for (const end = Date.now() + 2500; Date.now() < end; n++) {
      try {
        const f = files(ctx).list(a)[0] ?? createFile(ctx, a, 'n.md', 'text', 'owner')
        if (!fs.existsSync(path.join(h, 'n.md/old'))) plantPairs(h, path.join(h, 'n.md/old'), other)
        store.purge(f.id)
      } catch { /* still being changed */ }
    }
  } finally { await stop() }
  assert.ok(n > 10, String(n))
  assert.deepEqual(listing(other), ['a.md', 'photos', 'photos/a.jpg'])
})

test('a file that changes owner takes its versions along, and nothing that was put next to them', (t) => {
  const { ctx, a, dir, other } = setup(t), b = ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never).id
  const f = createFile(ctx, a, 'docs/n.md', 'one', 'owner'), h = path.join(dir, '.history/docs/n.md')
  fs.symlinkSync(other, path.join(h, 'link')); fs.symlinkSync(path.join(other, 'a.md'), path.join(h, '7')); fs.mkdirSync(path.join(h, 'more'))
  files(ctx).put({ ...files(ctx).get(f.id)!, agentId: b })
  const to = path.join(filesDir(ctx.cfg.dataRoot, { id: b, shared: false }), '.history/docs/n.md')
  assert.deepEqual(fs.readdirSync(to).sort(), ['1', 'meta.json']); assert.equal(fs.readFileSync(path.join(to, '1'), 'utf8'), 'one')
  assert.equal(versions(ctx).list(f.id).length, 1)
  assert.ok(!fs.existsSync(h)); assert.deepEqual(fs.readdirSync(other), ['a.md'])
})

test('copies of attachments are removed from the Bot\'s own folder only', (t) => {
  const { ctx, a, dir, other } = setup(t), copies = path.join(dir, '.attachments')
  const row = { id: 'a.md', agentId: a, name: 'x.txt', kind: 'text', size: 1, mediaType: 'text/plain', text: 'x', createdAt: 1 } as unknown as Attachment
  const turn = { tainted: false, sources: new Set<string>() }, c = { ctx, t: { agent: ctx.agents.get(a)! }, turn } as unknown as ToolCtx
  assert.ok(materialize(ctx, row)); taintReadable(c)
  assert.ok(turn.sources.has('unknown-source')); assert.deepEqual(fs.readdirSync(copies), [], 'a copy without its row goes')
  attachments(ctx).put(row as never); assert.ok(materialize(ctx, row)); unmaterialize(ctx, row); assert.deepEqual(fs.readdirSync(copies), [])
  fs.rmdirSync(copies); fs.symlinkSync(other, copies)
  taintReadable(c); unmaterialize(ctx, row)
  attachments(ctx).del(row.id); taintReadable(c)
  assert.deepEqual(fs.readdirSync(other), ['a.md'])
})

test('an empty job folder is removed where it is, not where its name leads later', linux, (t) => {
  const { dir, other } = setup(t), runs = path.join(dir, 'runs')
  fs.mkdirSync(path.join(runs, 'docs/.in'), { recursive: true }); fs.mkdirSync(path.join(other, 'docs')); fs.writeFileSync(path.join(other, 'docs/a.md'), NOTE)
  rightAfter(t, 'readdirSync', path.join(runs, 'docs'), () => linkInstead(runs, other))
  dropIfEmptyJob(path.join(runs, 'docs'))
  assert.deepEqual(listing(other), ['a.md', 'docs', 'docs/a.md'])
})

test('emptied folders are pruned, and none outside', linux, (t) => {
  const { ctx, a, dir, other } = setup(t), store = diskFiles(ctx), ref = { id: a, shared: false }
  fs.mkdirSync(path.join(dir, 'top/mid/low'), { recursive: true }); store.pruneFolder(ref, 'top'); assert.ok(!fs.existsSync(path.join(dir, 'top')))
  fs.mkdirSync(path.join(dir, 'top/mid/low'), { recursive: true }); fs.mkdirSync(path.join(other, 'mid/low'), { recursive: true })
  const native = fs.realpathSync.native, m = t.mock.method(fs.realpathSync, 'native', (p: string) => { const r = native(p); if (p === path.join(dir, 'top')) { m.mock.restore(); linkInstead(p, other) } return r })
  try { store.pruneFolder(ref, 'top') } catch { /* refused */ }
  assert.ok(fs.existsSync(path.join(dir, 'top-was')))
  assert.deepEqual(listing(other), ['a.md', 'mid', 'mid/low'])
})
