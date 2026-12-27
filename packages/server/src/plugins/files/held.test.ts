import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { atomicWrite, diskFiles } from './disk.js'
import { filesDir, held, readFileSafe } from './paths.js'
import { createFile, files } from './tools.js'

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

const SWAP = `
import ctypes, sys
c = ctypes.CDLL(None, use_errno=True); a, b = sys.argv[1].encode(), sys.argv[2].encode()
if c.renameat2(-100, a, -100, b, 2): sys.exit(3)
print('go', flush=True)
while True: c.renameat2(-100, a, -100, b, 2)
`
test('a folder that is replaced over and over is still the only one read, written and removed from', { skip: process.platform !== 'linux', timeout: 30_000 }, async (t) => {
  const { dir, other } = setup(t), docs = path.join(dir, 'docs')
  fs.mkdirSync(docs); fs.writeFileSync(path.join(docs, 'a.md'), 'mine'); fs.symlinkSync(other, path.join(dir, 'link'))
  const p = spawn('python3', ['-c', SWAP, docs, path.join(dir, 'link')], { stdio: ['ignore', 'pipe', 'ignore'] })
  const going = await new Promise<boolean>((res) => { p.stdout.once('data', () => res(true)); p.once('error', () => res(false)); p.once('exit', () => res(false)) })
  if (!going) return t.skip('no python3 with renameat2 here')
  const n = { read: 0, wrote: 0, moved: 0 }
  const attempt = (k: keyof typeof n, f: () => unknown) => { try { if (f() !== undefined) n[k]++ } catch (e) { if (e instanceof assert.AssertionError) throw e } }
  try {
    for (const end = Date.now() + 1500; Date.now() < end;) {
      attempt('read', () => { const b = readFileSafe(path.join(docs, 'a.md')); if (b) assert.equal(b.toString(), 'mine'); return b })
      attempt('wrote', () => { atomicWrite(path.join(docs, 'b.md'), 'x', dir); return 1 })
      attempt('moved', () => { held(path.join(docs, 'b.md'), dir, (x) => held(path.join(dir, 'c.md'), dir, (y) => fs.renameSync(x, y))); return 1 })
      attempt('moved', () => { held(path.join(docs, 'a.md'), dir, (x) => { const s = fs.readFileSync(x); fs.rmSync(x); fs.writeFileSync(x, s) }); return 1 })
    }
  } finally { p.kill('SIGKILL') }
  assert.ok(n.read && n.wrote && n.moved, JSON.stringify(n))
  assert.deepEqual(fs.readdirSync(other), ['a.md']); assert.equal(fs.readFileSync(path.join(other, 'a.md'), 'utf8'), NOTE)
})
