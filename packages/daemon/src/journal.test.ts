import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { ALREADY_RAN, RESTARTED, createExecutor } from './executor.js'
import { JOURNAL_FILE, createJournal } from './journal.js'

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'bh-journal-')))
const exit0: ResponseFrame = { type: 'control', requestId: 'a', event: 'exit', exitCode: 0 }

test('journal survives a reload: running stays running, done keeps its small result', () => {
  const root = tmp()
  const j = createJournal(root)
  j.begin('a', 'exec'); j.begin('b', 'exec'); j.finish('a', exit0)
  const k = createJournal(root)
  assert.equal(k.lookup('a')?.state, 'done')
  assert.deepEqual(k.lookup('a')?.result, exit0)
  assert.equal(k.lookup('b')?.state, 'running')
  assert.equal(k.lookup('zzz'), undefined)
})

test('journal: a big result is not kept, a torn last line is skipped, old and excess ids are pruned', () => {
  const root = tmp()
  const j = createJournal(root, { maxResultBytes: 50 })
  j.begin('big', 'exec'); j.finish('big', { type: 'file', requestId: 'big', path: 'x'.repeat(200) })
  appendFileSync(join(root, JOURNAL_FILE), '{"k":"b","id":"torn') // crash mid-write
  const k = createJournal(root)
  assert.equal(k.lookup('big')?.big, true)
  assert.equal(k.lookup('big')?.result, undefined)
  let t = 1_000_000
  const p = createJournal(tmp(), { maxAgeMs: 1000, maxIds: 3, now: () => t })
  p.begin('old', 'exec'); t += 5000
  for (const id of ['1', '2', '3', '4']) p.begin(id, 'exec')
  assert.equal(p.lookup('old'), undefined, 'older than maxAge')
  assert.equal(p.lookup('1'), undefined, 'over maxIds: oldest first')
  assert.ok(p.lookup('4'))
})

test('journal file is compacted so it stays bounded', () => {
  const root = tmp()
  let t = 0
  const j = createJournal(root, { maxAgeMs: 10, now: () => t })
  for (let i = 0; i < 300; i++) { j.begin(`x${i}`, 'exec'); t += 100 }
  createJournal(root, { maxAgeMs: 10, now: () => t }) // load prunes and rewrites
  assert.ok(readFileSync(join(root, JOURNAL_FILE), 'utf8').split('\n').length < 10)
})

const exec = (id: string, command: string): RequestFrame => ({ type: 'exec', requestId: id, kind: 'shell', command, timeoutSec: 10, authorizedBy: 'standing' })
const mk = (root: string) => {
  const out: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'always', localRoot: root }), send: (f) => out.push(f), journalRoot: root })
  return { ex, out }
}

test('a frame redelivered to a restarted executor is answered from the journal and never rerun', async () => {
  const root = tmp()
  const marker = join(root, 'marker')
  const a = mk(root)
  await a.ex.handle(exec('r1', `echo run >> ${marker}`))
  const b = mk(root) // new process, same data root
  await b.ex.handle(exec('r1', `echo run >> ${marker}`))
  assert.equal(readFileSync(marker, 'utf8'), 'run\n', 'ran once')
  assert.ok(b.out.some((f) => f.type === 'control' && f.event === 'exit' && f.exitCode === 0), 'stored exit resent')
})

test('a frame the dead daemon had begun but not finished is refused as unknown, not rerun', async () => {
  const root = tmp()
  const marker = join(root, 'marker')
  createJournal(root).begin('r2', 'exec') // the first run died after this fsync
  const b = mk(root)
  await b.ex.handle(exec('r2', `echo run >> ${marker}`))
  assert.deepEqual(b.out, [{ type: 'refused', requestId: 'r2', reason: RESTARTED }])
  assert.throws(() => readFileSync(marker))
})

test('a finished request whose result was too big says it already ran', async () => {
  const root = tmp()
  const j = createJournal(root, { maxResultBytes: 10 })
  j.begin('r3', 'upload'); j.finish('r3', { type: 'file', requestId: 'r3', path: '/a/long/path/that/is/big' })
  const b = mk(root)
  await b.ex.handle({ type: 'upload', requestId: 'r3', path: join(root, 'f'), contentBase64: 'aGk=', authorizedBy: 'standing' })
  assert.deepEqual(b.out, [{ type: 'refused', requestId: 'r3', reason: ALREADY_RAN }])
})

test('read-only frames are not journaled and may rerun', async () => {
  const root = tmp()
  const a = mk(root), b = mk(root)
  const ls: RequestFrame = { type: 'ls', requestId: 'r4', path: root, authorizedBy: 'standing' }
  await a.ex.handle(ls); await b.ex.handle(ls)
  assert.equal(a.out.length, 1); assert.equal(b.out.length, 1)
  assert.equal(createJournal(root).lookup('r4'), undefined)
})
