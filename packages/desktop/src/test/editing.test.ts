import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autosave, decideRemote, editSession, lineDiff, resolveConflict, type Timers } from '../renderer/src/lib/editing'

function fake() {
  let now = 0, id = 0
  const q = new Map<number, { at: number; fn: () => void }>()
  const timers: Timers = { set: (fn, ms) => { q.set(++id, { at: now + ms, fn }); return id }, clear: (h) => { q.delete(h as number) } }
  const tick = async (ms: number) => { now += ms; for (const [k, t] of [...q]) if (t.at <= now) { q.delete(k); t.fn() } await new Promise((r) => setImmediate(r)) }
  return { timers, tick }
}

test('autosave: debounces typing into one save of the latest text', async () => {
  const f = fake(), saved: string[] = []
  const a = autosave(async (t) => { saved.push(t) }, 1500, f.timers)
  a.change('a'); await f.tick(1000); a.change('ab'); await f.tick(1000)
  assert.deepEqual(saved, [])
  assert.equal(a.dirty, true)
  await f.tick(600)
  assert.deepEqual(saved, ['ab'])
  assert.equal(a.dirty, false)
})

test('autosave: flush saves now, once, and a later tick does not save again; saves never overlap', async () => {
  const f = fake(), saved: string[] = []
  let running = 0, overlap = false
  const a = autosave(async (t) => { running++; overlap ||= running > 1; await new Promise((r) => setTimeout(r, 5)); saved.push(t); running-- }, 1500, f.timers)
  a.change('x')
  const p = a.flush()
  a.change('xy')
  await a.flush()
  await p
  await f.tick(5000)
  assert.deepEqual(saved, ['x', 'xy'])
  assert.equal(overlap, false)
  await a.flush() // nothing pending: resolves, no save
  assert.equal(saved.length, 2)
})

test('autosave: cancel drops unsaved text; a failing save does not block the next', async () => {
  const f = fake(), saved: string[] = []
  let fail = true
  const a = autosave(async (t) => { if (fail) { fail = false; throw new Error('boom') } saved.push(t) }, 100, f.timers)
  a.change('gone'); a.cancel(); await f.tick(500)
  assert.deepEqual(saved, [])
  a.change('one'); await f.tick(200)
  a.change('two'); await f.tick(200)
  assert.deepEqual(saved, ['two'])
})

test('decideRemote: ignore stale, reload when idle, banner when typing or unsaved', () => {
  const base = { baseVersion: 3, dirty: false, lastTypedAt: 0, now: 100_000 }
  assert.equal(decideRemote({ ...base, serverVersion: 3 }), 'ignore')
  assert.equal(decideRemote({ ...base, serverVersion: 2 }), 'ignore')
  assert.equal(decideRemote({ ...base, serverVersion: 4 }), 'reload')
  assert.equal(decideRemote({ ...base, serverVersion: 4, dirty: true }), 'banner')
  assert.equal(decideRemote({ ...base, serverVersion: 4, lastTypedAt: 98_000 }), 'banner')
  assert.equal(decideRemote({ ...base, serverVersion: 4, lastTypedAt: 96_999 }), 'reload')
})

test('resolveConflict: keep mine saves on the new base, take theirs saves nothing', () => {
  const theirs = { text: 'bot text', version: 7 }
  assert.deepEqual(resolveConflict('mine', 'my text', theirs), { text: 'my text', base: 7, save: true })
  assert.deepEqual(resolveConflict('mine', 'bot text', theirs), { text: 'bot text', base: 7, save: false })
  assert.deepEqual(resolveConflict('theirs', 'my text', theirs), { text: 'bot text', base: 7, save: false })
})

test('lineDiff: theirs to mine', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nx\nc'), [
    { op: 'same', text: 'a' }, { op: 'del', text: 'b' }, { op: 'add', text: 'x' }, { op: 'same', text: 'c' },
  ])
  assert.deepEqual(lineDiff('a', 'a').map((l) => l.op), ['same'])
  assert.deepEqual(lineDiff('', 'q').map((l) => l.op), ['del', 'add'])
})

test('autosave: dirty while a save is in flight, and a failed save keeps its text so a remote reload cannot eat it', async () => {
  const f = fake()
  let release!: () => void
  const a = autosave(() => new Promise<void>((r) => { release = r }), 100, f.timers)
  a.change('typed'); await f.tick(200)
  assert.equal(a.dirty, true) // in flight
  release(); await f.tick(0)
  assert.equal(a.dirty, false)
  let fail = true
  const saved: string[] = []
  const b = autosave(async (t) => { if (fail) throw new Error('409'); saved.push(t) }, 100, f.timers)
  b.change('mine'); await f.tick(200)
  assert.equal(b.dirty, true) // failed: still unsaved
  fail = false
  await b.flush() // exit retries it
  assert.deepEqual(saved, ['mine'])
  assert.equal(b.dirty, false)
})

test('autosave: Take theirs (cancel) drops only the unsaved text, even when a save was failing; never saves it later', async () => {
  const f = fake(), saved: string[] = []
  let rejectSave!: () => void
  const a = autosave((t) => new Promise<void>((res, rej) => { rejectSave = () => rej(new Error('409')); saved.push(t) }), 100, f.timers)
  a.change('stale local'); await f.tick(200)
  a.cancel() // user clicked Take theirs while the save was still out
  rejectSave(); await f.tick(0)
  assert.equal(a.dirty, false)
  await a.flush()
  assert.deepEqual(saved, ['stale local']) // the one attempt only (the server refused it); nothing re-sent
})

test('editSession: 50 keystrokes then a blur make drafts and exactly one commit', async () => {
  const f = fake(), drafts: string[] = []
  let commits = 0
  const s = editSession({ draft: async (t) => { drafts.push(t) }, commit: async () => { commits++ } }, f.timers)
  let t = ''
  for (let i = 0; i < 50; i++) { t += 'x'; s.change(t); await f.tick(100) } // 100 ms apart: the 500 ms debounce never fires mid-typing
  assert.equal(drafts.length, 0)
  await s.end() // blur
  assert.deepEqual([drafts.length, drafts[0]!.length, commits], [1, 50, 1])
  await s.end()
  await f.tick(200_000)
  assert.equal(commits, 1)
})

test('editSession: drafts debounce at 500 ms, nothing changed means no commit, 120 s idle commits, a failed draft blocks the commit', async () => {
  const f = fake(), drafts: string[] = []
  let commits = 0, fail = false
  const s = editSession({ draft: async (t) => { if (fail) throw new Error('offline'); drafts.push(t) }, commit: async () => { commits++ } }, f.timers)
  await s.end()
  assert.equal(commits, 0)
  s.change('a'); await f.tick(499)
  assert.equal(drafts.length, 0)
  await f.tick(2)
  assert.deepEqual(drafts, ['a'])
  assert.equal(commits, 0)
  await f.tick(119_000)
  assert.equal(commits, 0)
  await f.tick(2_000)
  assert.equal(commits, 1) // idle
  s.change('ab'); await s.end() // Cmd+S
  assert.equal(commits, 2)
  fail = true
  s.change('abc')
  await s.end()
  assert.equal(commits, 2)
  assert.equal(s.dirty, true)
  fail = false
  await s.end()
  assert.deepEqual([commits, drafts.at(-1)], [3, 'abc'])
  s.change('zz'); s.cancel(); await s.end(); await f.tick(200_000)
  assert.equal(commits, 3)
})
