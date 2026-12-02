import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { hello } from '../../uploads/fixtures/make-fixtures.js'
import { diskFiles, TAINT_WINDOW_MS, UNKNOWN_SOURCE } from './disk.js'
import { extractAdopted } from './deliver.js'
import { cleanRel, filesDir, readFileSafe } from './paths.js'
import { createFile, files, versions, writeFile } from './tools.js'

function withCtx(fn: (x: { ctx: Ctx; a: string; root: string; dir: string; outside: string }) => Promise<void> | void): Promise<void> {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.ensureMain().id
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-outside-'))
  return Promise.resolve(fn({ ctx, a, root, dir: filesDir(root, { id: a, shared: false }), outside })).finally(() => (cleanup(), fs.rmSync(outside, { recursive: true, force: true })))
}
const ref = (a: string) => ({ id: a, shared: false })
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, t = turn()) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t } as never)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 15000) => { for (const t = Date.now(); !f() && Date.now() - t < ms; ) await sleep(20); assert.ok(f(), 'condition not met in time') }
/** macOS fs.watch drops events under load. Rewrite until the index sees the file. */
const land = async (dir: string, name: string, body: string, seen: () => boolean) => {
  const p = path.join(dir, name)
  for (let i = 0; i < 40 && !seen(); i++) { fs.writeFileSync(p, body); await sleep(50) }
  assert.ok(seen(), name)
}
const listing = (d: string) => fs.readdirSync(d)

test('escape: a link planted as .history (or inside it) never makes the host write or delete outside the folder', () => withCtx(async ({ ctx, a, dir, outside }) => {
  const f = createFile(ctx, a, 'notes/plan.md', 'v1', 'owner')
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'keep me')
  fs.mkdirSync(path.join(outside, 'plan.md'))
  fs.writeFileSync(path.join(outside, 'plan.md', 'precious'), 'keep me too')
  // the box replaces the history folder by a link to a host folder
  fs.rmSync(path.join(dir, '.history'), { recursive: true, force: true })
  fs.symlinkSync(outside, path.join(dir, '.history'))
  writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'v2' }, 'owner') // a write snapshots v1 into .history
  assert.deepEqual(listing(outside).sort(), ['plan.md', 'precious.txt'], 'nothing was written through the link')
  assert.equal(fs.lstatSync(path.join(dir, '.history')).isSymbolicLink(), false, 'the link was removed (never its target)')
  // an inner link: .history/notes -> outside; deleting the file must not remove outside/plan.md
  fs.rmSync(path.join(dir, '.history', 'notes'), { recursive: true, force: true })
  fs.symlinkSync(outside, path.join(dir, '.history', 'notes'))
  files(ctx).del(f.id)
  assert.equal(fs.readFileSync(path.join(outside, 'plan.md', 'precious'), 'utf8'), 'keep me too')
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep me')
  // .trash as a link
  const g = createFile(ctx, a, 'g.md', 'g', 'owner')
  fs.rmSync(path.join(dir, '.trash'), { recursive: true, force: true })
  fs.symlinkSync(outside, path.join(dir, '.trash'))
  files(ctx).del(g.id)
  assert.deepEqual(listing(outside).sort(), ['plan.md', 'precious.txt'])
}))

test('escape: history snapshots, meta and file reads that are links to host files are not followed', () => withCtx(async ({ ctx, a, dir, outside }) => {
  const secret = path.join(outside, 'secret.md')
  fs.writeFileSync(secret, 'HOST SECRET')
  const f = createFile(ctx, a, 'doc.md', 'one', 'owner')
  writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'two' }, 'owner')
  fs.rmSync(path.join(dir, '.history', 'doc.md', '1'))
  fs.symlinkSync(secret, path.join(dir, '.history', 'doc.md', '1'))
  assert.equal(versions(ctx).get(`${f.id}:1`)!.text, '', 'the planted snapshot reads as empty, not as the host file')
  // the file itself becomes a link: it is gone for the index (nothing is read through it)
  fs.rmSync(path.join(dir, 'doc.md'))
  fs.symlinkSync(secret, path.join(dir, 'doc.md'))
  assert.equal(files(ctx).get(f.id)!.text, '')
  assert.equal(readFileSafe(path.join(dir, 'doc.md')), undefined)
  diskFiles(ctx).reconcile(ref(a))
  assert.equal(fs.readFileSync(secret, 'utf8'), 'HOST SECRET')
  assert.ok(![...files(ctx).list(a)].some((x) => x.text.includes('HOST SECRET')))
}))

test('special files: a fifo in the folder neither hangs the scan nor is read', { timeout: 20_000 }, () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'real.md', 'real', 'owner')
  execFileSync('mkfifo', [path.join(dir, 'pipe.md')])
  diskFiles(ctx).reconcile(ref(a))
  assert.deepEqual(files(ctx).meta(a).map((x) => x.path), ['real.md'], 'a fifo is not a file')
  assert.equal(readFileSafe(path.join(dir, 'pipe.md')), undefined, 'returns at once')
  // the file swapped for a fifo after the index knew it
  fs.rmSync(path.join(dir, 'real.md'))
  execFileSync('mkfifo', [path.join(dir, 'real.md')])
  assert.equal(files(ctx).get(f.id)!.text, '')
  diskFiles(ctx).reconcile(ref(a)) // does not block either
}))

test('a forged trash record cannot launder a file: restore uses the index, and a record the index does not know is untrusted and gets a new id', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'tainted.md', 'from the web', 'agent', 'web')
  files(ctx).del(f.id)
  const item = diskFiles(ctx).trash(ref(a))[0]!
  // the box rewrites the trash record to look clean
  fs.writeFileSync(path.join(dir, '.trash', item.tid, 'entry.json'), JSON.stringify({ entry: { ...files(ctx).get(f.id), id: f.id, path: 'tainted.md', kind: 'md', version: 1 }, deletedAt: 1 }))
  const back = diskFiles(ctx).restore(ref(a), item.tid)
  assert.equal(back.id, f.id)
  assert.equal(back.source, 'web', 'the record in the index decides, not the folder')
  // a trash folder that was never recorded: untrusted, fresh id, no blob
  fs.mkdirSync(path.join(dir, '.trash', 'forged'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.trash', 'forged', 'data'), 'planted')
  fs.writeFileSync(path.join(dir, '.trash', 'forged', 'entry.json'), JSON.stringify({ entry: { id: 'someone-elses-id', path: 'planted.md', kind: 'md', version: 9, blobId: '../../../server', mediaType: 'x' }, deletedAt: 1 }))
  const listed = diskFiles(ctx).trash(ref(a)).find((i) => i.tid === 'forged')!
  assert.notEqual(listed.id, 'someone-elses-id')
  const r = diskFiles(ctx).restore(ref(a), 'forged')
  assert.deepEqual([r.source, r.blobId, r.id === 'someone-elses-id'], [UNKNOWN_SOURCE, undefined, false])
  assert.equal(files(ctx).get(r.id)!.text, 'planted')
  const t = turn()
  await call(ctx, a, 'file_read', { path: 'planted.md' }, t)
  assert.equal(t.tainted, true, 'reading it taints')
}))

test('the trash survives a restart (records are in the index)', () => withCtx(async ({ ctx, a }) => {
  const f = createFile(ctx, a, 'x.md', 'x', 'agent', 'gmail')
  files(ctx).del(f.id)
  const { FileStore } = await import('./disk.js')
  const fresh = new FileStore(ctx)
  assert.equal(fresh.trash(ref(a))[0]!.id, f.id)
  assert.equal(fresh.restore(ref(a), f.id).source, 'gmail')
}))

test('names: a name is limited in bytes too (CJK), long paths are refused or cut, accents compose', () => withCtx(async ({ ctx, a, dir }) => {
  const cjk = '漢'.repeat(100) // 100 characters, 300 bytes
  assert.throws(() => cleanRel(`${cjk}.md`), /too long/)
  assert.throws(() => createFile(ctx, a, `${cjk}.md`, 'x', 'owner'), /too long/)
  const cut = cleanRel(`${cjk}.md`, false)
  assert.ok(Buffer.byteLength(cut) <= 240 && cut.endsWith('.md'))
  createFile(ctx, a, `${'a'.repeat(197)}.md`, 'ok', 'owner') // 200 bytes: fine on disk, and so is its history
  assert.equal(files(ctx).byPath(ref(a), `${'a'.repeat(197)}.md`)!.text, 'ok')
  assert.throws(() => createFile(ctx, a, `${'b/'.repeat(8)}${'c'.repeat(201)}.md`, 'x', 'owner'), /too long|deep/)
  // an accent written decomposed on disk (Finder, a download) is found by its composed name, and the tools write the composed one to the same file
  fs.writeFileSync(path.join(dir, 'café.md'), 'nfd')
  diskFiles(ctx).reconcile(ref(a))
  assert.equal(files(ctx).byPath(ref(a), 'café.md')!.text, 'nfd')
  assert.throws(() => createFile(ctx, a, 'café.md', 'again', 'owner'), /already exists/)
}))

test('taint: a file that appears while a turn runs for too long is unknown-source, and reading it taints', () => withCtx(async ({ ctx, a, dir }) => {
  createFile(ctx, a, 'seed.md', 's', 'owner')
  ctx.agents.setStatus(a, 'working')
  const stop = diskFiles(ctx).watch({ debounceMs: 10, maxHoldMs: 150 })
  try {
    await sleep(50)
    fs.writeFileSync(path.join(dir, 'shell.md'), 'written by a shell in an untrusted turn')
    await until(() => !!files(ctx).byPath(ref(a), 'shell.md'), 5000)
    const f = files(ctx).byPath(ref(a), 'shell.md')!
    assert.deepEqual([f.source, f.author], [UNKNOWN_SOURCE, 'bot'], 'not the owner, not clean')
    // an edit of a clean owner file in the same state
    fs.writeFileSync(path.join(dir, 'seed.md'), 'changed meanwhile')
    await until(() => files(ctx).byPath(ref(a), 'seed.md')!.version === 2, 5000)
    assert.equal(files(ctx).byPath(ref(a), 'seed.md')!.source, UNKNOWN_SOURCE)
    const t = turn()
    await call(ctx, a, 'file_read', { path: 'shell.md' }, t)
    assert.deepEqual([t.tainted, [...t.sources]], [true, [UNKNOWN_SOURCE]])
    assert.ok(files(ctx).meta(a).every((x) => x.source), 'the context index marks them untrusted')
  } finally { stop(); ctx.agents.setStatus(a, 'idle') }
}))

test('taint: after a tainted turn, a process left in the box keeps writing under that turn\'s source until the window ends; the owner is clean outside it', () => withCtx(async ({ ctx, a, dir }) => {
  const d = diskFiles(ctx)
  d.ensure(ref(a))
  const stop = d.watch({ debounceMs: 10 })
  try {
    d.noteTaint(ref(a), 'web')
    await land(dir, 'late.md', 'a nohup job wrote this after the turn', () => !!files(ctx).byPath(ref(a), 'late.md'))
    assert.deepEqual([files(ctx).byPath(ref(a), 'late.md')!.source, files(ctx).byPath(ref(a), 'late.md')!.author], ['web', 'bot'])
    d.noteTaint(ref(a), 'web', -1) // window over
    await land(dir, 'finder.md', 'dropped in Finder', () => !!files(ctx).byPath(ref(a), 'finder.md'))
    assert.deepEqual([files(ctx).byPath(ref(a), 'finder.md')!.source, files(ctx).byPath(ref(a), 'finder.md')!.author], [undefined, 'owner'])
    assert.ok(TAINT_WINDOW_MS >= 60_000)
  } finally { stop() }
}))

test('taint: the plugin\'s turn end remembers the turn\'s source for the window', () => withCtx(async ({ ctx, a, dir }) => {
  diskFiles(ctx).ensure(ref(a))
  const stop = diskFiles(ctx).watch({ debounceMs: 10 })
  try {
    const t = turn(); t.tainted = true; t.sources.add('gmail')
    await ctx.plugins.get('files')!.turnEnd!(ctx, { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' } as never, t as never, { finalText: '', startedAt: 0, signal: new AbortController().signal })
    await land(dir, 'bg.md', 'later', () => !!files(ctx).byPath(ref(a), 'bg.md'))
    assert.equal(files(ctx).byPath(ref(a), 'bg.md')!.source, 'gmail')
  } finally { stop() }
}))

test('watch: a burst of many files is one pass, and reconcile writes nothing that wakes the watcher again', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, dir }) => {
  const d = diskFiles(ctx)
  d.ensure(ref(a))
  let passes = 0
  const real = d.reconcile.bind(d)
  d.reconcile = ((r, by) => { passes++; return real(r, by) }) as typeof d.reconcile
  const stop = d.watch({ debounceMs: 100, maxWaitMs: 2000 })
  try {
    await sleep(100)
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(dir, `f${i}.md`), `file ${i}`) // a checkout
    await until(() => files(ctx).meta(a).length === 300, 15_000)
    // under load the burst's trailing debounced pass can land after the index is full: wait for quiet before counting
    for (let last = -1; last !== passes;) { last = passes; await sleep(500) }
    const settled = passes
    assert.ok(settled <= 4, `a burst is a few passes, not ${settled}`)
    await sleep(800)
    assert.equal(passes, settled, 'our own snapshots and index writes do not trigger another pass')
  } finally { stop(); d.reconcile = real }
}))

test('adopt: a PDF dropped into the folder is read like an upload (text, pages, viewer) and keeps its place and id', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, dir }) => {
  const d = diskFiles(ctx)
  d.adopted = (r, ch) => { for (const c of ch) if (c.type === 'created') void extractAdopted(ctx, r, c.id) }
  fs.mkdirSync(path.join(dir, 'papers'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'papers', 'drop.pdf'), hello())
  d.reconcile(ref(a))
  const id = files(ctx).byPath(ref(a), 'papers/drop.pdf')!.id
  assert.equal(files(ctx).get(id)!.kind, 'other')
  await until(() => files(ctx).get(id)?.kind === 'pdf', 20_000)
  const f = files(ctx).get(id)!
  assert.deepEqual([f.pages, f.author, f.path, !!f.blobId], [2, 'owner', 'papers/drop.pdf', true])
  assert.match(f.text, /Hello page one/)
  assert.equal(files(ctx).meta(a).filter((x) => x.path === 'papers/drop.pdf').length, 1, 'one row, not two')
  d.reconcile(ref(a))
  assert.equal(files(ctx).meta(a).length, 1, 'a later pass does not adopt the file again')
  // one the Bot's shell wrote in a tainted turn keeps the source
  fs.writeFileSync(path.join(dir, 'shell.pdf'), hello())
  d.reconcile(ref(a), { author: 'bot', source: 'web' })
  const id2 = files(ctx).byPath(ref(a), 'shell.pdf')!.id
  await until(() => files(ctx).get(id2)?.kind === 'pdf', 20_000)
  assert.deepEqual([files(ctx).get(id2)!.source, files(ctx).get(id2)!.author], ['web', 'bot'])
  // garbage with a .pdf name stays a plain file
  fs.writeFileSync(path.join(dir, 'junk.pdf'), 'not a pdf at all')
  d.reconcile(ref(a))
  await sleep(300)
  assert.equal(files(ctx).byPath(ref(a), 'junk.pdf')!.kind, 'other')
}))

test('delete: an adopted PDF (has a blobId) leaves the folder too, so reconcile does not re-adopt it; restore brings it back once', { timeout: 60_000 }, () => withCtx(async ({ ctx, a, dir }) => {
  const d = diskFiles(ctx)
  d.adopted = (r, ch) => { for (const c of ch) if (c.type === 'created') void extractAdopted(ctx, r, c.id) }
  d.ensure(ref(a))
  const p = path.join(dir, 'drop.pdf')
  fs.writeFileSync(p, hello())
  d.reconcile(ref(a))
  const id = files(ctx).byPath(ref(a), 'drop.pdf')!.id
  await until(() => !!files(ctx).get(id)?.blobId, 20_000)
  assert.equal(d.del(id), true)
  assert.equal(fs.existsSync(p), false, 'file is gone from the folder')
  assert.ok(fs.existsSync(path.join(dir, '.trash', id, 'data')), 'file is in the trash')
  d.reconcile(ref(a))
  await sleep(300)
  assert.equal(files(ctx).meta(a).filter((x) => x.path === 'drop.pdf').length, 0, 'not re-adopted')
  assert.equal(files(ctx).meta(a).length, 0)
  const back = d.restore(ref(a), id)
  assert.equal(back.id, id)
  assert.ok(fs.existsSync(p))
  d.reconcile(ref(a))
  await sleep(300)
  assert.equal(files(ctx).meta(a).length, 1, 'a later pass adds nothing')
}))
