import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { BotFile, BotFileVersion } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { caps, diskFiles, KEEP_VERSIONS } from './disk.js'
import { migrateToDisk, readJournal } from './migrate.js'
import { cleanRel, filesDir, foldKey, indexFile, resolveIn, SHARED_DIR } from './paths.js'
import { searchFiles, setRg, rgPath } from './search.js'
import { createFile, files, saveFile, versions, writeFile } from './tools.js'

const A = { authorization: 'Bearer tok' }
function withCtx(fn: (x: { ctx: Ctx; a: string; root: string; dir: string }) => Promise<void> | void): Promise<void> {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.ensureMain().id
  return Promise.resolve(fn({ ctx, a, root, dir: filesDir(root, { id: a, shared: false }) })).finally(cleanup)
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, t = turn()) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t } as never)
const ref = (a: string) => ({ id: a, shared: false })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 3000) => { for (const t = Date.now(); !f() && Date.now() - t < ms; ) await sleep(20); assert.ok(f(), 'condition not met in time') }

// ---- path safety ----
test('paths: ".." absolute, backslash, NUL, dot names and hidden folders are refused; names are cleaned; "/" nests', () => {
  for (const bad of ['../x.md', 'a/../../x.md', '/etc/passwd', '~/x.md', 'C:/x.md', 'a\\b.md', 'a\0.md', '.hidden.md', 'a/.history/x', '.History/x', '.TRASH/x', 'a/..', '']) assert.throws(() => cleanRel(bad), /./, JSON.stringify(bad))
  assert.equal(cleanRel('notes//plan.md'), 'notes/plan.md')
  assert.equal(cleanRel('./a/./b.md'), 'a/b.md')
  assert.equal(cleanRel('  a \u202e/b\u0001.md '), 'a/b.md')
  assert.equal(foldKey('Notes.md'), foldKey('nOtEs.MD'))
  assert.equal(foldKey('é.md'), foldKey('e\u0301.md'), 'NFC and NFD spellings are one name')
  assert.throws(() => cleanRel('a/'.repeat(9) + 'x'), /deep/)
})

test('paths: a symlink anywhere on the way is refused, for reading, writing and the tools', () => withCtx(async ({ ctx, a, dir, root }) => {
  const f = createFile(ctx, a, 'real/n.md', 'hi', 'owner')
  const outside = path.join(root, 'outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'secret.md'), 'SECRET')
  fs.symlinkSync(outside, path.join(dir, 'link'))
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(dir, 'file-link.md'))
  assert.throws(() => resolveIn(dir, 'link/secret.md'), /symbolic link/)
  assert.throws(() => resolveIn(dir, 'file-link.md'), /symbolic link/)
  assert.throws(() => createFile(ctx, a, 'link/new.md', 'x', 'owner'), /symbolic link/)
  assert.equal(fs.existsSync(path.join(outside, 'new.md')), false)
  await assert.rejects(call(ctx, a, 'file_read', { path: 'link/secret.md' }), /No such file|symbolic link/)
  await assert.rejects(call(ctx, a, 'file_create', { path: 'link/x.md', text: 'x' }), /symbolic link/)
  await assert.rejects(call(ctx, a, 'file_search', { q: 'SECRET', folder: 'link' }), /symbolic link/)
  // the folder scan does not follow them either, and a search never lists them
  diskFiles(ctx).reconcile(ref(a))
  assert.deepEqual(files(ctx).meta(a).map((x) => x.path), ['real/n.md'])
  assert.equal((await searchFiles(ctx, [ref(a)], 'SECRET')).length, 0)
  assert.equal(files(ctx).get(f.id)!.text, 'hi')
}))

test('paths: tool paths cannot leave the Bot root; another Bot and a crew are reached only through their own roots', () => withCtx(async ({ ctx, a }) => {
  const b = ctx.agents.create({ name: 'B' }).id
  createFile(ctx, b, 'theirs.md', 'B-ONLY', 'owner')
  createFile(ctx, a, 'mine.md', 'A-ONLY', 'owner')
  for (const p of ['../' + b + '/files/theirs.md', '../../bots/' + b + '/files/theirs.md', '/etc/passwd', 'theirs.md', `${b}/theirs.md`]) await assert.rejects(call(ctx, a, 'file_read', { path: p }), /No such file|Use a path|\.\./, p)
  await assert.rejects(call(ctx, a, 'file_read', { path: '@crew/mine.md' }), /not in a crew/)
  await assert.rejects(call(ctx, a, 'file_create', { path: '../escape.md', text: 'x' }), /\.\./)
  await assert.rejects(call(ctx, a, 'file_move', { from: 'mine.md', to: '../mine.md' }), /\.\./)
  await assert.rejects(call(ctx, a, 'file_read', { path: '.history/mine.md/1' }), /dot/)
  assert.match(await call(ctx, a, 'file_read', { path: 'mine.md' }), /A-ONLY/)
  // an id of another Bot's file is also refused
  await assert.rejects(call(ctx, a, 'file_read', { id: files(ctx).meta(b)[0]!.id }), /No such file/)
}))

test('paths: names that differ only in case or normalisation are one file', () => withCtx(async ({ ctx, a, dir }) => {
  createFile(ctx, a, 'Notes.md', 'one', 'owner')
  await assert.rejects(call(ctx, a, 'file_create', { path: 'notes.MD', text: 'two' }), /already exists/)
  await assert.rejects(call(ctx, a, 'file_create', { path: 'x/../Notes.md', text: 'two' }), /\.\./)
  assert.match(await call(ctx, a, 'file_read', { path: 'NOTES.md' }), /one/)
  createFile(ctx, a, 'Docs/a.md', 'x', 'owner')
  assert.equal(resolveIn(dir, 'docs/A.md').rel, 'Docs/a.md', 'folders and files are spelled as they exist')
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.toLowerCase() === 'docs'), ['Docs'])
}))

// ---- history ----
test('history: every write is a snapshot under .history/<path>/<version>, the last 50 are kept, restore makes a new version', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'h.md', 'v1', 'owner')
  let cur = f
  for (let i = 2; i <= KEEP_VERSIONS + 5; i++) cur = saveFile(ctx, cur, cur.version, `v${i}`)!
  const rows = versions(ctx).list(f.id)
  assert.equal(rows.length, KEEP_VERSIONS)
  assert.equal(rows[0]!.version, 6)
  assert.equal(rows.at(-1)!.version, KEEP_VERSIONS + 5)
  const hist = path.join(dir, '.history', 'h.md')
  assert.deepEqual(fs.readdirSync(hist).filter((n) => n !== 'meta.json').map(Number).sort((x, y) => x - y)[0], 6, 'pruned snapshots are gone from disk')
  assert.equal(fs.readFileSync(path.join(hist, '55'), 'utf8'), 'v55')
  assert.equal(versions(ctx).get(`${f.id}:5`), undefined)
  assert.equal(versions(ctx).get(`${f.id}:10`)!.text, 'v10')
  assert.equal(fs.readFileSync(path.join(dir, 'h.md'), 'utf8'), 'v55')
  const app = createApp(ctx, 'tok')
  const r = await app.request(`/api/files/${f.id}/restore`, { method: 'POST', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ version: 10 }) })
  assert.equal(r.status, 200)
  assert.equal(files(ctx).get(f.id)!.text, 'v10')
  assert.equal(files(ctx).get(f.id)!.version, 56)
}))

test('history: a rename or move takes the history with it; baseVersion still works', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'a.md', 'one', 'owner')
  saveFile(ctx, f, 1, 'two')
  await call(ctx, a, 'file_move', { from: 'a.md', to: 'sub/dir/b.md' })
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), false)
  assert.equal(fs.readFileSync(path.join(dir, 'sub/dir/b.md'), 'utf8'), 'two')
  assert.equal(fs.existsSync(path.join(dir, '.history', 'a.md')), false)
  assert.deepEqual(versions(ctx).list(f.id).map((v) => v.version), [1, 2])
  assert.equal(files(ctx).get(f.id)!.path, 'sub/dir/b.md')
  assert.equal(files(ctx).get(f.id)!.version, 2, 'a move is not an edit')
  assert.match(await call(ctx, a, 'file_edit', { path: 'sub/dir/b.md', baseVersion: 2, ops: [{ op: 'str_replace', old: 'two', new: 'three' }] }), /version 3/)
  await assert.rejects(call(ctx, a, 'file_move', { from: 'sub/dir/b.md', to: 'sub/dir/b.md/x.md' }), /folder|file/)
}))

test('move: a text file over 1 MiB or not UTF-8 keeps its bytes; file_read refuses the big one', () => withCtx(async ({ ctx, a, dir }) => {
  const d = diskFiles(ctx)
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'log.txt'), 'small')
  fs.writeFileSync(path.join(dir, 'x.csv'), Buffer.from('caf\xe9,1\n', 'latin1'))
  d.reconcile(ref(a))
  const big = Buffer.alloc(1_048_576 + 10, 'a')
  fs.writeFileSync(path.join(dir, 'log.txt'), big)
  d.reconcile(ref(a))
  await call(ctx, a, 'file_move', { from: 'log.txt', to: 'sub/run.log.txt' })
  await call(ctx, a, 'file_move', { from: 'x.csv', to: 'sub/y.csv' })
  assert.equal(fs.statSync(path.join(dir, 'sub/run.log.txt')).size, big.length)
  assert.deepEqual(fs.readFileSync(path.join(dir, 'sub/y.csv')), Buffer.from('caf\xe9,1\n', 'latin1'))
  await assert.rejects(call(ctx, a, 'file_read', { path: 'sub/run.log.txt' }), /over the 1 MiB limit/)
}))

// ---- trash ----
test('trash: delete moves the file and its history to .trash, Restore puts both back with the same id and version', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'notes/t.md', 'one', 'agent')
  saveFile(ctx, files(ctx).get(f.id)!, 1, 'two')
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request(`/api/files/${f.id}`, { method: 'DELETE', headers: A })).status, 200)
  assert.equal(files(ctx).get(f.id), undefined)
  assert.equal(fs.existsSync(path.join(dir, 'notes/t.md')), false)
  assert.equal(fs.existsSync(path.join(dir, '.trash', f.id, 'data')), true)
  const t = await (await app.request(`/api/files/trash?agentId=${a}`, { headers: A })).json() as Array<{ tid: string; path: string; expiresAt: number }>
  assert.deepEqual(t.map((x) => x.path), ['notes/t.md'])
  assert.ok(t[0]!.expiresAt - Date.now() > 29 * 86_400_000)
  // the name was taken meanwhile
  createFile(ctx, a, 'notes/t.md', 'new', 'owner')
  const r = await app.request('/api/files/trash/restore', { method: 'POST', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: a, tid: t[0]!.tid }) })
  assert.equal(r.status, 200)
  const back = files(ctx).get(f.id)!
  assert.deepEqual([back.path, back.version, back.text], ['notes/t (restored).md', 2, 'two'])
  assert.deepEqual(versions(ctx).list(f.id).map((v) => v.version), [1, 2])
  assert.equal(versions(ctx).get(`${f.id}:1`)!.text, 'one')
  assert.deepEqual(await (await app.request(`/api/files/trash?agentId=${a}`, { headers: A })).json(), [])
}))

test('trash: swept after 30 days, not before; emptying it deletes for good; purge leaves nothing', () => withCtx(async ({ ctx, a, dir }) => {
  const x = createFile(ctx, a, 'x.md', 'x', 'owner'), y = createFile(ctx, a, 'y.md', 'y', 'owner'), z = createFile(ctx, a, 'z.md', 'z', 'owner')
  const d = diskFiles(ctx)
  d.del(x.id); d.del(y.id)
  assert.equal(d.sweepTrash(Date.now() + 29 * 86_400_000), 0)
  assert.equal(d.trash(ref(a)).length, 2)
  assert.equal(d.sweepTrash(Date.now() + 31 * 86_400_000), 2)
  assert.equal(fs.existsSync(path.join(dir, '.trash', x.id)), false)
  assert.equal(d.purge(z.id), true)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.history', '.trash'].filter((n) => fs.existsSync(path.join(dir, n))))
  assert.equal(fs.existsSync(path.join(dir, 'z.md')), false)
  assert.equal(fs.existsSync(path.join(dir, '.history', 'z.md')), false)
}))

test('trash: the agent tool deletes to the trash; folder delete trashes everything inside', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'proj/a.md', 'a', 'owner'); createFile(ctx, a, 'proj/deep/b.md', 'b', 'owner'); createFile(ctx, a, 'keep.md', 'k', 'owner')
  assert.match(await call(ctx, a, 'file_delete', { path: 'keep.md' }), /Trash for 30 days/)
  const app = createApp(ctx, 'tok')
  const r = await (await app.request(`/api/files/folder?agentId=${a}&path=proj`, { method: 'DELETE', headers: A })).json() as { removed: number }
  assert.equal(r.removed, 2)
  assert.deepEqual(files(ctx).meta(a), [])
  assert.equal(diskFiles(ctx).trash(ref(a)).length, 3)
}))

// ---- watcher: external edits ----
test('watch: our own writes are not edits (no extra version), an external edit is a new version authored by the owner', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'w.md', 'one', 'agent')
  const d = diskFiles(ctx)
  assert.deepEqual(d.reconcile(ref(a)), [], 'nothing to pick up after our own write')
  saveFile(ctx, files(ctx).get(f.id)!, 1, 'two')
  assert.deepEqual(d.reconcile(ref(a)), [])
  assert.equal(files(ctx).get(f.id)!.version, 2)
  fs.writeFileSync(path.join(dir, 'w.md'), 'three, from an editor')
  assert.deepEqual(d.reconcile(ref(a)).map((c) => [c.type, c.id]), [['edited', f.id]])
  const now = files(ctx).get(f.id)!
  assert.deepEqual([now.version, now.text], [3, 'three, from an editor'])
  assert.equal(versions(ctx).get(`${f.id}:3`)!.author, 'owner')
  assert.equal(versions(ctx).get(`${f.id}:2`)!.text, 'two')
  // same content again (a touch, a save with no change): nothing
  fs.writeFileSync(path.join(dir, 'w.md'), 'three, from an editor')
  assert.deepEqual(d.reconcile(ref(a)), [])
  assert.equal(files(ctx).get(f.id)!.version, 3)
  // the editor is stale: saving through the app with the old base is refused
  assert.equal(saveFile(ctx, files(ctx).get(f.id)!, 2, 'stale'), undefined)
}))

test('watch: an atomic save (temp file, then rename over the file) is one edit with the same id', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'doc.md', 'one', 'owner')
  const d = diskFiles(ctx)
  fs.writeFileSync(path.join(dir, 'doc.md.tmp.1234'), 'saved by vscode')
  fs.writeFileSync(path.join(dir, 'doc.md~'), 'one') // an editor backup
  assert.deepEqual(d.reconcile(ref(a)), [], 'a temp file alone is not adopted')
  fs.renameSync(path.join(dir, 'doc.md.tmp.1234'), path.join(dir, 'doc.md'))
  assert.deepEqual(d.reconcile(ref(a)).map((c) => c.type), ['edited'])
  assert.deepEqual(files(ctx).meta(a).map((x) => [x.id, x.path, x.version]), [[f.id, 'doc.md', 2]])
  assert.equal(files(ctx).get(f.id)!.text, 'saved by vscode')
}))

test('watch: a rename in Finder keeps the id and the history; a delete goes to the trash; a new file is adopted as the owner\'s', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'old.md', 'content', 'agent')
  saveFile(ctx, files(ctx).get(f.id)!, 1, 'content 2')
  const g = createFile(ctx, a, 'gone.md', 'bye', 'owner')
  const d = diskFiles(ctx)
  fs.mkdirSync(path.join(dir, 'sub'))
  fs.renameSync(path.join(dir, 'old.md'), path.join(dir, 'sub', 'new.md'))
  fs.rmSync(path.join(dir, 'gone.md'))
  fs.writeFileSync(path.join(dir, 'fresh.py'), 'print(1)')
  fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from([1, 0, 2, 0]))
  const ch = d.reconcile(ref(a)).map((c) => [c.type, c.path]).sort()
  assert.deepEqual(ch, [['created', 'blob.bin'], ['created', 'fresh.py'], ['deleted', 'gone.md'], ['moved', 'sub/new.md']])
  assert.deepEqual([files(ctx).get(f.id)!.path, files(ctx).get(f.id)!.version], ['sub/new.md', 2])
  assert.deepEqual(versions(ctx).list(f.id).map((v) => v.version), [1, 2])
  assert.equal(files(ctx).get(g.id), undefined)
  assert.deepEqual(d.trash(ref(a)).map((t) => [t.id, t.path]), [[g.id, 'gone.md']])
  const restored = d.restore(ref(a), g.id)
  assert.equal(restored.text, 'bye')
  const fresh = files(ctx).byPath(ref(a), 'fresh.py')!
  assert.deepEqual([fresh.author, fresh.kind, fresh.version, fresh.text], ['owner', 'txt', 1, 'print(1)'])
  assert.equal(versions(ctx).get(`${fresh.id}:1`)!.author, 'owner')
  assert.deepEqual([files(ctx).byPath(ref(a), 'blob.bin')!.kind, files(ctx).byPath(ref(a), 'blob.bin')!.text], ['other', ''])
  assert.deepEqual(d.reconcile(ref(a)), [], 'settled')
}))

test('watch: a folder that cannot be listed (or node_modules) never makes its files look deleted', () => withCtx(async ({ ctx, a, dir }) => {
  const x = createFile(ctx, a, 'locked/x.md', 'x', 'owner')
  const y = createFile(ctx, a, 'node_modules/pkg/y.md', 'y', 'owner')
  const z = createFile(ctx, a, 'open/z.md', 'z', 'owner')
  const d = diskFiles(ctx)
  fs.chmodSync(path.join(dir, 'locked'), 0)
  fs.rmSync(path.join(dir, 'open', 'z.md'))
  try {
    assert.deepEqual(d.reconcile(ref(a)).map((c) => [c.type, c.path]), [['deleted', 'open/z.md']])
  } finally { fs.chmodSync(path.join(dir, 'locked'), 0o755) }
  assert.ok(files(ctx).get(x.id) && files(ctx).get(y.id))
  assert.equal(files(ctx).get(z.id), undefined)
  assert.deepEqual(d.reconcile(ref(a)), [], 'nothing trashed once it is readable again')
}))

test('watch: what the Bot\'s shell wrote during a turn is attributed to the Bot and carries the turn taint', () => withCtx(async ({ ctx, a, dir }) => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'shell.md'), 'from a tainted turn')
  const t = turn(); t.tainted = true; t.sources.add('web')
  await ctx.plugins.get('files')!.turnEnd!(ctx, { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' } as never, t as never, { finalText: '', startedAt: 0, signal: new AbortController().signal })
  const f = files(ctx).byPath(ref(a), 'shell.md')!
  assert.deepEqual([f.author, f.source], ['bot', 'web'])
  assert.equal(versions(ctx).get(`${f.id}:1`)!.author, 'agent')
  const rt = turn()
  await call(ctx, a, 'file_read', { path: 'shell.md' }, rt)
  assert.equal(rt.tainted, true)
}))

test('watch: fs.watch picks up an editor save live (debounced) and stops when told', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'live.md', 'one', 'owner')
  const stop = diskFiles(ctx).watch({ debounceMs: 40 })
  try {
    await sleep(100)
    fs.writeFileSync(path.join(dir, 'live.md.swp'), 'junk')
    fs.writeFileSync(path.join(dir, 'live.md.tmp'), 'two via rename')
    fs.renameSync(path.join(dir, 'live.md.tmp'), path.join(dir, 'live.md'))
    await until(() => files(ctx).get(f.id)!.version === 2)
    assert.equal(files(ctx).get(f.id)!.text, 'two via rename')
    assert.equal(files(ctx).meta(a).length, 1, 'swap files are not adopted')
    fs.writeFileSync(path.join(dir, 'later.md'), 'x')
    await until(() => !!files(ctx).byPath(ref(a), 'later.md'))
  } finally { stop() }
  fs.writeFileSync(path.join(dir, 'live.md'), 'after stop')
  await sleep(200)
  assert.equal(files(ctx).get(f.id)!.version, 2)
}))

test('watch: a Bot in the middle of a turn is left alone until the turn ends (then the turn attributes it)', () => withCtx(async ({ ctx, a, dir }) => {
  createFile(ctx, a, 'busy.md', 'one', 'owner')
  ctx.agents.setStatus(a, 'working')
  const stop = diskFiles(ctx).watch({ debounceMs: 20, maxHoldMs: 60_000 })
  try {
    await sleep(80)
    fs.writeFileSync(path.join(dir, 'busy.md'), 'two')
    await sleep(1300)
    assert.equal(files(ctx).byPath(ref(a), 'busy.md')!.version, 1, 'held while the Bot works')
    ctx.agents.setStatus(a, 'idle')
    await until(() => files(ctx).byPath(ref(a), 'busy.md')!.version === 2, 4000)
  } finally { stop() }
}))

// ---- search ----
test('search: ripgrep and the JS scan agree; folder filter; uploads\' extracted text; hidden folders and links excluded; hits carry ids', () => withCtx(async ({ ctx, a, dir }) => {
  createFile(ctx, a, 'a.md', 'alpha\nNeedle one\nomega', 'owner')
  createFile(ctx, a, 'sub/b.txt', 'nothing\nthe NEEDLE two', 'owner')
  createFile(ctx, a, 'sub/deep/c.md', 'x', 'owner')
  writeFile(ctx, { id: 'pdf1', agentId: a, name: 'p.pdf', kind: 'pdf', version: 1, text: 'pdf says needle three', blobId: 'b'.repeat(64), createdAt: 1, updatedAt: 1 } as BotFile, 'owner')
  fs.mkdirSync(path.join(dir, '.history', 'zzz'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.history', 'zzz', '1'), 'needle in history')
  fs.writeFileSync(path.join(dir, '.gitignore'), '*.md\n')
  const shape = (hs: Awaited<ReturnType<typeof searchFiles>>) => hs.map((h) => [h.n, h.path, h.line, h.text]).sort()
  const viaRg = rgPath() ? await searchFiles(ctx, [ref(a)], 'needle') : undefined
  setRg(null)
  try {
    const js = await searchFiles(ctx, [ref(a)], 'needle')
    assert.deepEqual(js.map((h) => h.path).sort(), ['a.md', 'p.pdf', 'sub/b.txt'])
    assert.ok(js.every((h) => h.id))
    assert.deepEqual(js.map((h) => h.n), [1, 2, 3])
    if (viaRg) assert.deepEqual(viaRg.map((h) => h.path).sort(), js.map((h) => h.path).sort(), 'same files with ripgrep')
    if (viaRg) assert.deepEqual(shape(viaRg).map((x) => x.slice(1)), shape(js).map((x) => x.slice(1)))
    assert.deepEqual((await searchFiles(ctx, [ref(a)], 'needle', 'sub')).map((h) => h.path), ['sub/b.txt'])
    assert.deepEqual(await searchFiles(ctx, [ref(a)], 'no such thing'), [])
    await assert.rejects(searchFiles(ctx, [ref(a)], '  '), /search for/)
    assert.match(await call(ctx, a, 'file_search', { q: 'needle', folder: 'sub' }), /^\[1\] sub\/b\.txt:2: the NEEDLE two {2}\(id /)
  } finally { setRg(undefined) }
}))

test('search: a sourced file taints the turn; crew files are searched through @crew only for members', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'clean.md', 'findme', 'owner')
  createFile(ctx, a, 'dirty.md', 'findme too', 'agent', 'web')
  const t = turn()
  const out = await call(ctx, a, 'file_search', { q: 'findme' }, t)
  assert.equal((out.match(/\[\d\]/g) ?? []).length, 2)
  assert.equal(t.tainted, true)
  assert.ok(t.sources.has('web'))
  const t2 = turn()
  await call(ctx, a, 'file_search', { q: 'findme', folder: 'nowhere' }, t2)
  assert.equal(t2.tainted, false)
}))

test('search: the Library finds files by content and shows the matching line', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'shopping.md', 'milk\nthe secret ingredient is saffron\neggs', 'owner')
  createFile(ctx, a, 'other.md', 'nothing here', 'owner')
  const app = createApp(ctx, 'tok')
  const r = await (await app.request('/api/library?q=saffron', { headers: A })).json() as { items: Array<{ title: string; match?: string }> }
  assert.deepEqual(r.items.map((i) => i.title), ['shopping.md'])
  assert.equal(r.items[0]!.match, 'the secret ingredient is saffron')
  const byTitle = await (await app.request('/api/library?q=shopping', { headers: A })).json() as { items: Array<{ match?: string }> }
  assert.equal(byTitle.items[0]!.match, undefined)
}))

// ---- tools: folders ----
test('tools: nested create, list by folder, move, section prefix and the old id-based shapes all work', () => withCtx(async ({ ctx, a, dir }) => {
  const made = await call(ctx, a, 'file_create', { path: 'notes/2026/plan.md', text: 'plan' })
  const id = /file (\S+) /.exec(made)![1]!
  assert.equal(fs.readFileSync(path.join(dir, 'notes/2026/plan.md'), 'utf8'), 'plan')
  assert.match(await call(ctx, a, 'file_list', {}), new RegExp(`^${id} · notes/2026/plan\\.md · 4 B · v1`))
  assert.equal(await call(ctx, a, 'file_list', { folder: 'elsewhere' }), 'No files.')
  assert.match(await call(ctx, a, 'file_list', { folder: 'notes' }), /plan\.md/)
  assert.equal(await call(ctx, a, 'file_read', { id }), await call(ctx, a, 'file_read', { path: 'notes/2026/plan.md' }))
  await call(ctx, a, 'file_create', { name: 'old-shape.md', text: 'x' }) // `name` still works
  assert.match(await call(ctx, a, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'rename', name: 'renamed.md' }] }), /version 2/)
  assert.equal(files(ctx).get(id)!.path, 'notes/2026/renamed.md')
  await call(ctx, a, 'file_create', { path: 'code/run.py', text: 'print(1)' })
  await assert.rejects(call(ctx, a, 'file_create', { path: 'x.exe', text: 'x' }), /Only text files/)
  assert.match(await call(ctx, a, 'file_edit', { path: 'code/run.py', baseVersion: 1, ops: [{ op: 'replace_all', text: 'print(2)' }] }), /version 2/)
}))

test('the folder tree route lists files and empty folders; folders can be made and renamed; moving by drag is a move', () => withCtx(async ({ ctx, a }) => {
  const app = createApp(ctx, 'tok')
  const J = { ...A, 'content-type': 'application/json' }
  createFile(ctx, a, 'a/one.md', '1', 'owner'); createFile(ctx, a, 'top.md', 't', 'owner')
  assert.equal((await app.request('/api/files/folder', { method: 'POST', headers: J, body: JSON.stringify({ agentId: a, path: 'empty/inner' }) })).status, 200)
  const tree = await (await app.request(`/api/files/tree?agentId=${a}`, { headers: A })).json() as { folders: string[]; files: Array<{ path: string; size: number; text?: string }> }
  assert.deepEqual(tree.folders, ['a', 'empty', 'empty/inner'])
  assert.deepEqual(tree.files.map((f) => f.path).sort(), ['a/one.md', 'top.md'])
  assert.ok(tree.files.every((f) => f.text === undefined))
  const top = files(ctx).byPath(ref(a), 'top.md')!
  assert.equal((await app.request('/api/files/move', { method: 'POST', headers: J, body: JSON.stringify({ agentId: a, id: top.id, to: 'a/top.md' }) })).status, 200)
  assert.equal(files(ctx).get(top.id)!.path, 'a/top.md')
  assert.equal((await app.request('/api/files/move', { method: 'POST', headers: J, body: JSON.stringify({ agentId: a, id: top.id, to: '../x.md' }) })).status, 400)
  const loc = await (await app.request(`/api/files/${top.id}/location`, { headers: A })).json() as { dir: string; file: string }
  assert.ok(loc.file.endsWith(path.join('a', 'top.md')) && loc.dir === path.dirname(loc.file))
  // another Bot's id through this Bot's folder route is refused
  const other = ctx.agents.create({ name: 'O' }).id
  assert.equal((await app.request('/api/files/move', { method: 'POST', headers: J, body: JSON.stringify({ agentId: other, id: top.id, to: 'x.md' }) })).status, 404)
}))

test('crew folder: shared files live in crews/<id>/files, a member reaches them with @crew/, a stranger does not', () => withCtx(async ({ ctx, a, root }) => {
  ctx.store('crews').put({ id: 's1', name: 'Crew', color: 'blue', collapsed: false, memberIds: [a], instructions: '', threadSessionId: 'ts1', createdAt: 1 } as never)
  const outsider = ctx.agents.create({ name: 'Out' }).id
  const made = await call(ctx, a, 'file_create', { path: 'plan/shared.md', text: 'SHARED', scope: 'crew' })
  assert.match(made, /Created file/)
  assert.equal(fs.readFileSync(path.join(root, SHARED_DIR, 's1', 'files', 'plan/shared.md'), 'utf8'), 'SHARED')
  assert.equal(fs.existsSync(indexFile(root, { id: 's1', shared: true })), true)
  assert.match(await call(ctx, a, 'file_read', { path: '@crew/plan/shared.md' }), /SHARED/)
  assert.match(await call(ctx, a, 'file_list', {}), /plan\/shared\.md.*\(crew\)/)
  assert.match(await call(ctx, a, 'file_search', { q: 'shared' }), /@crew\/plan\/shared\.md:1/)
  await assert.rejects(call(ctx, outsider, 'file_read', { path: '@crew/plan/shared.md' }), /not in a crew/)
  await assert.rejects(call(ctx, a, 'file_move', { from: '@crew/plan/shared.md', to: 'mine.md' }), /either in your files or/)
  assert.match(await call(ctx, a, 'file_move', { from: '@crew/plan/shared.md', to: '@crew/moved.md' }), /@crew\/moved\.md/)
}))

test('taint: the index keeps source and author across a restart; sourced files stay sourced when moved, edited by the owner or restored', () => withCtx(async ({ ctx, a, root }) => {
  const f = createFile(ctx, a, 'src.md', 'from the web', 'agent', 'web')
  await call(ctx, a, 'file_move', { from: 'src.md', to: 'moved/src.md' })
  assert.equal(files(ctx).get(f.id)!.source, 'web')
  saveFile(ctx, files(ctx).get(f.id)!, 1, 'owner edit')
  assert.equal(files(ctx).get(f.id)!.source, 'web', 'an owner save does not launder it')
  diskFiles(ctx).del(f.id)
  assert.equal(diskFiles(ctx).restore(ref(a), f.id).source, 'web')
  const ix = JSON.parse(fs.readFileSync(indexFile(root, ref(a)), 'utf8')) as { entries: Array<{ id: string; source?: string; author?: string }> }
  assert.deepEqual(ix.entries.map((e) => [e.id, e.source, e.author]), [[f.id, 'web', 'bot']])
  const t = turn()
  await call(ctx, a, 'file_read', { path: 'moved/src.md' }, t)
  assert.equal(t.tainted, true)
  // a folder edit by someone else cannot clear it: the source is in the index, outside the Bot's folder
  fs.writeFileSync(path.join(filesDir(root, ref(a)), 'moved/src.md'), 'rewritten in the shell')
  diskFiles(ctx).reconcile(ref(a))
  assert.equal(files(ctx).get(f.id)!.source, 'web')
}))

// ---- migration ----
function legacy(ctx: Ctx, a: string) {
  const rows = ctx.store<BotFile & { migratedAt?: number }>('files'), vers = ctx.store<BotFileVersion>('file_versions')
  const t = 1_700_000_000_000
  rows.put({ id: 'f1', agentId: a, name: 'plan.md', kind: 'md', version: 3, text: 'v3 text', createdAt: t, updatedAt: t + 3, author: 'owner' })
  for (const [v, text, author] of [[1, 'v1', 'agent'], [2, 'v2 text', 'owner'], [3, 'v3 text', 'owner']] as const) vers.put({ id: `f1:${v}`, agentId: 'f1', fileId: 'f1', version: v, text, name: 'plan.md', createdAt: t + v, author })
  rows.put({ id: 'f2', agentId: a, name: 'plan.md', kind: 'md', version: 1, text: 'duplicate name', createdAt: t, updatedAt: t, source: 'web' }) // two rows with one name used to be possible
  vers.put({ id: 'f2:1', agentId: 'f2', fileId: 'f2', version: 1, text: 'duplicate name', name: 'plan.md', createdAt: t, author: 'agent' })
  rows.put({ id: 'f3', agentId: a, name: '.secret.md', kind: 'md', version: 1, text: 'dot name', createdAt: t, updatedAt: t, delivered: t + 5 })
  rows.put({ id: 'f4', agentId: a, name: 'scan.pdf', kind: 'pdf', version: 2, text: 'extracted pdf text', blobId: 'c'.repeat(64), size: 1234, pages: 2, mediaType: 'application/pdf', createdAt: t, updatedAt: t })
  rows.put({ id: 'f5', agentId: 'sec1', ownerKind: 'section', name: 'shared.md', kind: 'md', version: 1, text: 'crew text', createdAt: t, updatedAt: t, autoSaved: true })
  vers.put({ id: 'f5:1', agentId: 'f5', fileId: 'f5', version: 1, text: 'crew text', name: 'shared.md', createdAt: t, author: 'agent' })
  rows.put({ id: 'f6', agentId: a, name: 'big.md', kind: 'md', version: 60, text: 'v60', createdAt: t, updatedAt: t })
  for (let v = 1; v <= 60; v++) vers.put({ id: `f6:${v}`, agentId: 'f6', fileId: 'f6', version: v, text: `v${v}`, name: 'big.md', createdAt: t + v, author: 'owner' })
}

test('migration: rows become folders with ids, versions, authors, taint, delivered and blob refs kept; old rows are marked, not deleted', () => withCtx(async ({ ctx, a, root, dir }) => {
  legacy(ctx, a)
  const j = migrateToDisk(ctx)!
  assert.deepEqual([j.phase, j.imported, j.failed], ['done', 6, []])
  assert.equal(readJournal(ctx)!.phase, 'done')
  const f1 = files(ctx).get('f1')!
  assert.deepEqual([f1.path, f1.version, f1.text, f1.author, f1.createdAt], ['plan.md', 3, 'v3 text', 'owner', 1_700_000_000_000])
  assert.equal(fs.readFileSync(path.join(dir, 'plan.md'), 'utf8'), 'v3 text')
  assert.deepEqual(versions(ctx).list('f1').map((v) => [v.version, v.author]), [[1, 'agent'], [2, 'owner'], [3, 'owner']])
  assert.equal(versions(ctx).get('f1:2')!.text, 'v2 text')
  assert.deepEqual(fs.readdirSync(path.join(dir, '.history', 'plan.md')).sort(), ['1', '2', '3', 'meta.json'])
  const f2 = files(ctx).get('f2')!
  assert.deepEqual([f2.path, f2.source, f2.author], ['plan (2).md', 'web', 'bot'], 'the second same-named file gets a free name; source and inferred author carry over')
  assert.deepEqual([files(ctx).get('f3')!.path, files(ctx).get('f3')!.delivered, files(ctx).get('f3')!.author], ['_secret.md', 1_700_000_000_005, 'bot'])
  const f4 = files(ctx).get('f4')!
  assert.deepEqual([f4.blobId, f4.text, f4.pages, f4.size, f4.author, f4.version], ['c'.repeat(64), 'extracted pdf text', 2, 1234, 'owner', 2])
  assert.equal(fs.existsSync(path.join(dir, 'scan.pdf')), false, 'uploads stay in the blob store')
  const f5 = files(ctx).get('f5')!
  assert.deepEqual([f5.agentId, f5.ownerKind, f5.autoSaved, f5.text], ['sec1', 'crew', true, 'crew text'])
  assert.equal(fs.readFileSync(path.join(root, SHARED_DIR, 'sec1', 'files', 'shared.md'), 'utf8'), 'crew text')
  assert.equal(versions(ctx).list('f6').length, KEEP_VERSIONS, 'the last 50 versions')
  assert.equal(versions(ctx).list('f6')[0]!.version, 11)
  // old rows: still there, marked
  const old = ctx.store<BotFile & { migratedAt?: number }>('files').list()
  assert.equal(old.length, 6)
  assert.ok(old.every((r) => typeof r.migratedAt === 'number'))
  assert.equal(ctx.store('file_versions').list('f1').length, 3, 'old version rows are kept too')
}))

test('migration: idempotent (a second boot does nothing), and a disk edit made since is never overwritten', () => withCtx(async ({ ctx, a, dir }) => {
  legacy(ctx, a)
  migrateToDisk(ctx)
  assert.equal(migrateToDisk(ctx), undefined, 'every row is marked: nothing pending')
  // rows still unmarked (a crash before the marks): rerun repairs the disk and keeps newer edits
  const rows = ctx.store<BotFile & { migratedAt?: number }>('files')
  for (const r of rows.list()) rows.put({ ...r, migratedAt: undefined })
  saveFile(ctx, files(ctx).get('f1')!, 3, 'edited after the migration') // disk is now v4
  fs.writeFileSync(path.join(dir, 'plan (2).md'), 'tampered') // same version as the old row, different content
  const j = migrateToDisk(ctx)!
  assert.deepEqual([j.phase, j.imported, j.failed], ['done', 6, []])
  assert.deepEqual([files(ctx).get('f1')!.version, files(ctx).get('f1')!.text], [4, 'edited after the migration'])
  assert.equal(files(ctx).get('f2')!.text, 'duplicate name', 'a damaged copy at the same version is repaired from the old row')
  assert.equal(files(ctx).meta(a).length, 5 + 0, 'no duplicates were made')
  assert.equal(new Set(files(ctx).meta().map((f) => f.id)).size, files(ctx).meta().length)
}))

test('migration: a crash halfway (some rows on disk, the index not written) continues cleanly; a row that cannot move stays unmarked and is retried', () => withCtx(async ({ ctx, a, dir, root }) => {
  legacy(ctx, a)
  // simulate: f1's file was written but the process died before the index was saved
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'plan.md'), 'v3 text')
  // and f3 cannot be written because a folder sits at its target
  fs.mkdirSync(path.join(dir, '_secret.md'))
  const err = console.error
  console.error = () => {}
  let j
  try { j = migrateToDisk(ctx)! } finally { console.error = err }
  assert.equal(j.phase, 'verifying')
  assert.deepEqual(j.failed, ['f3'])
  const rows = ctx.store<BotFile & { migratedAt?: number }>('files')
  assert.deepEqual(rows.list().filter((r) => !r.migratedAt).map((r) => r.id), ['f3'], 'only the failed one stays in use')
  assert.equal(files(ctx).get('f1')!.text, 'v3 text')
  assert.equal(files(ctx).meta(a).filter((f) => f.path === 'plan.md').length, 1)
  fs.rmdirSync(path.join(dir, '_secret.md'))
  const again = migrateToDisk(ctx)!
  assert.deepEqual([again.phase, again.imported, again.failed], ['done', 1, []])
  assert.equal(files(ctx).get('f3')!.text, 'dot name')
  void root
}))

test('migration: runs from the plugin\'s boot hook, and a restart reads the same files from disk', () => withCtx(async ({ ctx, a, root }) => {
  legacy(ctx, a)
  await ctx.plugins.get('files')!.migrate!(ctx)
  assert.equal(files(ctx).get('f1')!.text, 'v3 text')
  // a fresh store (a restart) rebuilds everything from the index and the folder
  const { FileStore } = await import('./disk.js')
  const fresh = new FileStore(ctx)
  assert.equal(fresh.get('f1')!.text, 'v3 text')
  assert.equal(fresh.versions.get('f1:1')!.text, 'v1')
  assert.deepEqual(fresh.meta(a).map((f) => f.id).sort(), ['f1', 'f2', 'f3', 'f4', 'f6'])
  void root
}))

test('a corrupt index is set aside and the folder is adopted again', () => withCtx(async ({ ctx, a, root }) => {
  createFile(ctx, a, 'keep.md', 'kept', 'owner')
  const { FileStore } = await import('./disk.js')
  fs.writeFileSync(indexFile(root, ref(a)), '{not json')
  const fresh = new FileStore(ctx)
  assert.deepEqual(fresh.meta(a), [])
  fresh.reconcile(ref(a))
  assert.deepEqual(fresh.meta(a).map((f) => f.path), ['keep.md'])
  assert.ok(fs.readdirSync(path.dirname(indexFile(root, ref(a)))).some((n) => n.includes('.bad-')))
}))

test('cap: more files than the cap are refused by the tools and not adopted from the folder', () => withCtx(async ({ ctx, a, dir }) => {
  const was = caps.files
  caps.files = 3
  try {
    for (const n of ['1', '2', '3']) createFile(ctx, a, `${n}.md`, n, 'owner')
    assert.throws(() => createFile(ctx, a, '4.md', '4', 'owner'), /At most 3 files/)
    fs.writeFileSync(path.join(dir, '5.md'), '5')
    const w = console.warn; console.warn = () => {}
    try { diskFiles(ctx).reconcile(ref(a)) } finally { console.warn = w }
    assert.equal(files(ctx).meta(a).length, 3)
    assert.equal(diskFiles(ctx).leftOut(ref(a)), 1, 'and it is counted, so the list can say so')
    fs.rmSync(path.join(dir, '5.md'))
    diskFiles(ctx).reconcile(ref(a))
    assert.equal(diskFiles(ctx).leftOut(ref(a)), 0)
  } finally { caps.files = was }
}))

test('an edit made in an editor a moment ago (watcher not yet run) still makes the app\'s save stale: 409, and the agent\'s edit is told to re-read', () => withCtx(async ({ ctx, a, dir }) => {
  const f = createFile(ctx, a, 'race.md', 'one', 'owner')
  const app = createApp(ctx, 'tok')
  fs.writeFileSync(path.join(dir, 'race.md'), 'edited in VS Code')
  const put = await app.request(`/api/files/${f.id}`, { method: 'PUT', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ baseVersion: 1, text: 'my older view' }) })
  assert.equal(put.status, 409)
  assert.equal(files(ctx).get(f.id)!.text, 'edited in VS Code', 'the editor\'s text was not overwritten')
  assert.equal(files(ctx).get(f.id)!.version, 2)
  fs.writeFileSync(path.join(dir, 'race.md'), 'edited again')
  await assert.rejects(call(ctx, a, 'file_edit', { path: 'race.md', baseVersion: 2, ops: [{ op: 'rename', name: 'x.md' }] }), /version 3/)
}))

test('tools: creating a file publishes no inbox item', () => withCtx(async ({ ctx, a, dir }) => {
  await call(ctx, a, 'file_create', { path: 'quiet.md', text: 'hi' })
  assert.equal(fs.readFileSync(path.join(dir, 'quiet.md'), 'utf8'), 'hi')
  assert.equal(ctx.inbox.list().filter((i) => i.kind === 'file').length, 0)
}))
