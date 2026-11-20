import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync, chmodSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createExecutor, type DaemonSettings } from './executor.js'
import { createUndo } from './undo.js'

function rig(over: Partial<DaemonSettings> = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'undo-home-')))
  const root = join(home, 'work')
  const undoRoot = join(home, '.boathouse', 'undo')
  mkdirSync(root, { recursive: true })
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'undo-out-')))
  const settings = { localToolPermission: 'always', localRoot: root, ...over } as DaemonSettings
  const frames: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => settings, send: (f) => frames.push(f), deny: { home, dataRoot: join(home, '.boathouse') }, undoRoot })
  let n = 0
  const call = async (f: Omit<RequestFrame, 'requestId' | 'authorizedBy'> & Record<string, unknown>) => {
    frames.length = 0
    await ex.handle({ requestId: `r${++n}`, authorizedBy: 'approval', ...f } as RequestFrame)
    return frames.at(-1) as Extract<ResponseFrame, { type: 'file' | 'file_error' | 'refused' }>
  }
  const write = (path: string, text: string) => call({ type: 'upload', path, contentBase64: Buffer.from(text).toString('base64') })
  const restore = (undoId: string) => call({ type: 'restore', undoId })
  return { home, root, undoRoot, outside, write, restore, settings, call }
}
const noteOf = (f: unknown) => (f as { note?: string }).note ?? ''

test('overwrite then undo restores bytes and mode; a second undo is a clear no-op', async () => {
  const r = rig()
  const p = join(r.root, 'a.txt')
  writeFileSync(p, 'old'); chmodSync(p, 0o600)
  const t = new Date('2020-01-02T03:04:05Z'); utimesSync(p, t, t)
  const w = await r.write(p, 'new') as { undoId?: string }
  assert.ok(w.undoId)
  assert.equal(readFileSync(p, 'utf8'), 'new')
  const u = await r.restore(w.undoId!)
  assert.match(noteOf(u), /Restored the previous version/)
  assert.equal(readFileSync(p, 'utf8'), 'old')
  assert.equal(statSync(p).mode & 0o777, 0o600)
  assert.equal(Math.floor(statSync(p).mtimeMs / 1000), Math.floor(t.getTime() / 1000))
  assert.match(noteOf(await r.restore(w.undoId!)), /already undone/)
  assert.equal(readFileSync(p, 'utf8'), 'old')
})

test('create then undo deletes the file', async () => {
  const r = rig()
  const p = join(r.root, 'sub', 'b.txt')
  const w = await r.write(p, 'hi') as { undoId?: string }
  assert.ok(w.undoId && existsSync(p))
  assert.match(noteOf(await r.restore(w.undoId!)), /did not exist/)
  assert.ok(!existsSync(p))
})

test('changed since the write: refused, newer work kept', async () => {
  const r = rig()
  const p = join(r.root, 'c.txt')
  writeFileSync(p, 'old')
  const w = await r.write(p, 'new') as { undoId?: string }
  writeFileSync(p, 'owner edit')
  assert.match(noteOf(await r.restore(w.undoId!)), /changed since/)
  assert.equal(readFileSync(p, 'utf8'), 'owner edit')
  rmSync(p)
  assert.match(noteOf(await r.restore(w.undoId!)), /changed since/) // deleted counts as changed
})

test('chained writes undo newest first; the older one is refused until then', async () => {
  const r = rig()
  const p = join(r.root, 'd.txt')
  writeFileSync(p, 'A')
  const w1 = await r.write(p, 'B') as { undoId?: string }
  const w2 = await r.write(p, 'C') as { undoId?: string }
  assert.match(noteOf(await r.restore(w1.undoId!)), /changed since/)
  await r.restore(w2.undoId!); assert.equal(readFileSync(p, 'utf8'), 'B')
  await r.restore(w1.undoId!); assert.equal(readFileSync(p, 'utf8'), 'A')
})

test('old file too large: write still happens, no backup, clear note', async () => {
  const r = rig()
  const p = join(r.root, 'big.bin')
  writeFileSync(p, Buffer.alloc(2048))
  const u = createUndo(r.undoRoot, { maxFile: 1024 })
  const b = u.begin(p)
  assert.equal(b.id, undefined)
  assert.match(b.note!, /no undo: file too large/)
  assert.ok(!existsSync(r.undoRoot) || readdirSync(r.undoRoot).length === 0)
})

test('prune by count, size and age; entries without meta are cleaned', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'undo-prune-')))
  const p = join(dir, 'f'); writeFileSync(p, 'x'.repeat(10))
  let clock = 1_000_000
  const mk = (lim: Parameters<typeof createUndo>[1]) => createUndo(join(dir, 'u'), lim, () => clock)
  const add = (u: ReturnType<typeof mk>) => { const b = u.begin(p); b.commit(Buffer.from('y')); clock += 10; return b.id! }
  const ids = (u?: unknown) => (void u, readdirSync(join(dir, 'u')).sort())
  let u = mk({ maxEntries: 2 })
  const a = add(u), b = add(u), c = add(u)
  u.prune()
  assert.deepEqual(ids(), [b, c].sort()); assert.ok(!ids().includes(a))
  u = mk({ maxBytes: 15 }); u.prune() // each entry is 10 bytes: only the newest fits
  assert.deepEqual(ids(), [c])
  u = mk({ maxAgeMs: 5 }); clock += 100; u.prune()
  assert.deepEqual(ids(), [])
  mkdirSync(join(dir, 'u', '11111111-1111-1111-1111-111111111111')); u.prune()
  assert.deepEqual(ids(), [])
})

test('backup dir is 0700 and its files 0600', async () => {
  const r = rig()
  const p = join(r.root, 'e.txt'); writeFileSync(p, 'old')
  const w = await r.write(p, 'new') as { undoId?: string }
  assert.equal(statSync(r.undoRoot).mode & 0o777, 0o700)
  const d = join(r.undoRoot, w.undoId!)
  assert.equal(statSync(d).mode & 0o777, 0o700)
  for (const f of readdirSync(d)) assert.equal(statSync(join(d, f)).mode & 0o777, 0o600, f)
})

test('symlink escape: write through a symlink out of the root is refused with no backup', async () => {
  const r = rig()
  writeFileSync(join(r.outside, 'secret.txt'), 'outside')
  symlinkSync(join(r.outside, 'secret.txt'), join(r.root, 'link.txt'))
  symlinkSync(r.outside, join(r.root, 'dir'))
  for (const p of [join(r.root, 'link.txt'), join(r.root, 'dir', 'secret.txt')]) {
    const f = await r.write(p, 'pwned')
    assert.equal(f.type, 'file_error')
    assert.equal(readFileSync(join(r.outside, 'secret.txt'), 'utf8'), 'outside')
  }
  assert.ok(!existsSync(r.undoRoot) || readdirSync(r.undoRoot).length === 0)
})

test('symlink escape on restore: the path swapped for a symlink out of the root is refused', async () => {
  const r = rig()
  const sub = join(r.root, 'sub'); mkdirSync(sub)
  const p = join(sub, 'f.txt'); writeFileSync(p, 'old')
  const w = await r.write(p, 'new') as { undoId?: string }
  rmSync(sub, { recursive: true })
  writeFileSync(join(r.outside, 'f.txt'), 'new') // same content as the write produced: the hash check alone would pass
  symlinkSync(r.outside, sub)
  const f = await r.restore(w.undoId!)
  assert.equal(f.type, 'file_error')
  assert.equal(readFileSync(join(r.outside, 'f.txt'), 'utf8'), 'new')
})

test('restore re-checks confinement and deny: a tampered path or a shrunk root is refused', async () => {
  const r = rig()
  const p = join(r.root, 'g.txt'); writeFileSync(p, 'old')
  const w = await r.write(p, 'new') as { undoId?: string }
  const metaFile = join(r.undoRoot, w.undoId!, 'meta.json')
  const m = JSON.parse(readFileSync(metaFile, 'utf8'))
  writeFileSync(metaFile, JSON.stringify({ ...m, path: join(r.outside, 'x.txt') }))
  assert.equal((await r.restore(w.undoId!)).type, 'file_error')
  writeFileSync(metaFile, JSON.stringify({ ...m, path: join(r.home, '.boathouse', 'settings.json') }))
  mkdirSync(join(r.home, '.boathouse'), { recursive: true })
  r.settings.localRoot = r.home
  assert.equal((await r.restore(w.undoId!)).type, 'refused')
  writeFileSync(metaFile, JSON.stringify(m))
  r.settings.localRoot = join(r.root, 'nope'); mkdirSync(r.settings.localRoot)
  assert.equal((await r.restore(w.undoId!)).type, 'file_error')
  assert.equal(readFileSync(p, 'utf8'), 'new')
})

test('restore follows the write permission: ask without approval and halted are refused', async () => {
  const r = rig({ localToolPermission: 'ask' })
  const p = join(r.root, 'h.txt'); writeFileSync(p, 'old')
  const w = await r.write(p, 'new') as { undoId?: string }
  const f = await r.call({ type: 'restore', undoId: w.undoId!, authorizedBy: 'owner' }) as { type: string }
  assert.equal(f.type, 'refused')
  assert.equal(readFileSync(p, 'utf8'), 'new')
})

test('a denied or failed write leaves no backup', async () => {
  const r = rig()
  mkdirSync(join(r.home, '.ssh'))
  const denied = await r.write(join(r.home, '.ssh', 'k'), 'x') // outside root first
  assert.equal(denied.type, 'file_error')
  r.settings.localRoot = r.home
  assert.equal((await r.write(join(r.home, '.ssh', 'k'), 'x')).type, 'refused')
  r.settings.localRoot = r.root
  mkdirSync(join(r.root, 'adir'))
  assert.equal((await r.write(join(r.root, 'adir'), 'x')).type, 'file_error') // a directory: not a regular file, write fails
  const halted = rig({ halted: true } as never)
  assert.equal((await halted.write(join(halted.root, 'z'), 'x')).type, 'refused')
  for (const x of [r, halted]) assert.ok(!existsSync(x.undoRoot) || readdirSync(x.undoRoot).length === 0)
})
