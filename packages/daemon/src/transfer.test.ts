import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createExecutor, type DaemonSettings } from './executor.js'
import { createJournal } from './journal.js'
import { createTransfers, partialPath } from './transfer.js'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'xfer-home-')))
const ctx = { home, dataRoot: join(home, '.boathouse') }
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const TID = 'transfer-0001-aaaa'

function rig(o: { level?: DaemonSettings['localToolPermission']; journal?: boolean; ttlMs?: number; free?: () => Promise<number> } = {}) {
  const root = realpathSync(mkdtempSync(join(home, 'case-')))
  const frames: ResponseFrame[] = []
  const settings: DaemonSettings = { localToolPermission: o.level ?? 'always', localRoot: root }
  const transfers = createTransfers({ ttlMs: o.ttlMs, free: o.free })
  const mk = () => createExecutor({ journal: o.journal ? createJournal(join(root, '.j')) : null, getSettings: () => settings, send: (f) => frames.push(f), deny: ctx, undoRoot: join(root, '.undo'), transfers })
  let n = 0
  const chunk = (target: string, body: Buffer, offset: number, len: number, extra: Partial<Extract<RequestFrame, { type: 'upload_chunk' }>> = {}): RequestFrame => ({
    type: 'upload_chunk', requestId: `r${++n}`, transferId: TID, path: target, offset, total: body.length,
    contentBase64: body.subarray(offset, offset + len).toString('base64'), ...(offset + len >= body.length ? { sha256: sha(body) } : {}), authorizedBy: 'approval', ...extra,
  })
  const last = () => frames[frames.length - 1]!
  return { root, frames, ex: mk(), mk, chunk, last, transfers }
}

test('in-order chunks append, the last one verifies and renames into place with no partial left', async () => {
  const r = rig()
  const body = randomBytes(3000), target = join(r.root, 'sub/out.bin')
  await r.ex.handle(r.chunk(target, body, 0, 1000))
  assert.deepEqual(r.last(), { type: 'chunk_ack', requestId: 'r1', transferId: TID, nextOffset: 1000 })
  assert.ok(existsSync(partialPath(target, TID)))
  assert.ok(!existsSync(target))
  await r.ex.handle(r.chunk(target, body, 1000, 1000))
  assert.equal((r.last() as { nextOffset: number }).nextOffset, 2000)
  await r.ex.handle(r.chunk(target, body, 2000, 1000))
  assert.equal(r.last().type, 'file')
  assert.deepEqual(readFileSync(target), body)
  assert.deepEqual(readdirSync(join(r.root, 'sub')), ['out.bin'])
})

test('a file may be any size the disk has room for; without room it is refused before a byte is written', async () => {
  const MB = 1024 * 1024
  let room = 10_000 * MB
  const r = rig({ free: async () => room })
  const body = randomBytes(1000), first = (name: string, total: number, id: string) => r.ex.handle(r.chunk(join(r.root, name), body, 0, 1000, { total, transferId: id, sha256: undefined }))
  await first('big.bin', 5000 * MB, 'transfer-big-0001')
  assert.equal((r.last() as { nextOffset: number }).nextOffset, 1000)
  room = 5400 * MB // it fits, but would leave under 500 MB
  await first('tight.bin', 5000 * MB, 'transfer-big-0002')
  assert.match((r.last() as { message: string }).message, /not enough free disk space/)
  room = 1 * MB
  await first('small.bin', 2 * MB, 'transfer-big-0003')
  assert.match((r.last() as { message: string }).message, /not enough free disk space/)
  assert.deepEqual(readdirSync(r.root).filter((n) => /tight|small/.test(n)), [])
})

test('a duplicate chunk (lost ack) is re-acked without changing the file; a resent last chunk gets the same result', async () => {
  const r = rig({ journal: true })
  const body = randomBytes(2500), target = join(r.root, 'dup.bin')
  await r.ex.handle(r.chunk(target, body, 0, 1000))
  await r.ex.handle(r.chunk(target, body, 0, 1000)) // resent
  assert.equal((r.last() as { nextOffset: number }).nextOffset, 1000)
  assert.equal(statSync(partialPath(target, TID)).size, 1000)
  await r.ex.handle(r.chunk(target, body, 1000, 1500))
  assert.equal(r.last().type, 'file')
  await r.ex.handle(r.chunk(target, body, 1000, 1500)) // last chunk again: its ack was lost
  assert.equal(r.last().type, 'file')
  assert.deepEqual(readFileSync(target), body)
  // the journal did not turn redelivery into "outcome unknown"
  assert.ok(!r.frames.some((f) => f.type === 'refused'))
})

test('a daemon restarted mid-transfer resumes from the partial file (journal says running, not outcome unknown)', async () => {
  const r = rig({ journal: true })
  const body = randomBytes(2000), target = join(r.root, 'resume.bin')
  await r.ex.handle(r.chunk(target, body, 0, 1000))
  const fresh = createExecutor({ journal: createJournal(join(r.root, '.j')), getSettings: () => ({ localToolPermission: 'always', localRoot: r.root }), send: (f) => r.frames.push(f), deny: ctx, undoRoot: join(r.root, '.undo'), transfers: createTransfers() })
  await fresh.handle({ type: 'transfer_status', requestId: 's1', transferId: TID, path: target, authorizedBy: 'approval' })
  assert.equal((r.last() as { nextOffset: number }).nextOffset, 1000)
  await fresh.handle(r.chunk(target, body, 1000, 1000))
  assert.equal(r.last().type, 'file')
  assert.deepEqual(readFileSync(target), body)
})

test('a gap is refused with the offset the daemon holds', async () => {
  const r = rig()
  const body = randomBytes(3000), target = join(r.root, 'gap.bin')
  await r.ex.handle(r.chunk(target, body, 0, 1000))
  await r.ex.handle(r.chunk(target, body, 2000, 1000))
  assert.equal(r.last().type, 'chunk_ack')
  assert.equal((r.last() as { nextOffset: number }).nextOffset, 1000)
  assert.equal(statSync(partialPath(target, TID)).size, 1000)
  const big = randomBytes(8000)
  await r.ex.handle(r.chunk(target, big, 5000, 10, { transferId: 'transfer-0002-bbbb' })) // a transfer this daemon never saw
  assert.equal((r.last() as { nextOffset: number }).nextOffset, 0)
})

test('a sha256 mismatch is rejected and leaves no final file and no partial', async () => {
  const r = rig()
  const body = randomBytes(1500), target = join(r.root, 'bad.bin')
  writeFileSync(target, 'old')
  await r.ex.handle(r.chunk(target, body, 0, 1000))
  await r.ex.handle(r.chunk(target, body, 1000, 500, { sha256: 'f'.repeat(64) }))
  assert.equal(r.last().type, 'file_error')
  assert.match((r.last() as { message: string }).message, /Checksum/)
  assert.equal(readFileSync(target, 'utf8'), 'old')
  assert.deepEqual(readdirSync(r.root).filter((n) => n.includes('partial')), [])
  const fresh = rig()
  const t2 = join(fresh.root, 'new.bin')
  await fresh.ex.handle(fresh.chunk(t2, body, 0, 1000))
  await fresh.ex.handle(fresh.chunk(t2, body, 1000, 500, { sha256: 'f'.repeat(64) }))
  assert.ok(!existsSync(t2))
})

test('permission denied on the first chunk: nothing is written', async () => {
  const body = randomBytes(2000)
  const never = rig({ level: 'never' })
  await never.ex.handle(never.chunk(join(never.root, 'x.bin'), body, 0, 1000))
  assert.equal(never.last().type, 'refused')
  assert.deepEqual(readdirSync(never.root).filter((n) => n.startsWith('x.bin')), [])
  const ask = rig({ level: 'ask' })
  await ask.ex.handle(ask.chunk(join(ask.root, 'y.bin'), body, 0, 1000, { authorizedBy: 'owner' }))
  assert.equal(ask.last().type, 'refused')
  const deny = rig()
  await deny.ex.handle(deny.chunk(join(deny.root, '.env'), body, 0, 1000))
  assert.equal(deny.last().type, 'refused')
  assert.deepEqual(readdirSync(deny.root).filter((n) => n.startsWith('.env')), [])
  await deny.ex.handle(deny.chunk('/etc/outside.bin', body, 0, 1000)) // outside localRoot
  assert.equal(deny.last().type, 'file_error')
})

test('abort deletes the partial; old partials of the same target are swept by TTL', async () => {
  const r = rig({ ttlMs: 50 })
  const body = randomBytes(2000), target = join(r.root, 'a.bin')
  await r.ex.handle(r.chunk(target, body, 0, 1000))
  await r.ex.handle({ type: 'transfer_status', requestId: 'ab', transferId: TID, path: target, abort: true, authorizedBy: 'approval' })
  assert.ok(!existsSync(partialPath(target, TID)))
  await r.ex.handle(r.chunk(target, body, 0, 1000, { transferId: 'transfer-0003-cccc' }))
  await new Promise((res) => setTimeout(res, 80))
  assert.equal(await r.transfers.sweep(), 1)
  assert.ok(!existsSync(partialPath(target, 'transfer-0003-cccc')))
  // a partial left by a dead process is removed when the next transfer to the same target starts
  const orphan = partialPath(target, 'transfer-0004-dddd')
  writeFileSync(orphan, 'x'); utimesSync(orphan, 1, 1)
  await r.ex.handle(r.chunk(target, body, 0, 1000, { transferId: 'transfer-0005-eeee' }))
  assert.ok(!existsSync(orphan))
})

test('read_chunk returns <= 1 MiB slices with total, eof and the whole-file sha256 at the end', async () => {
  const r = rig()
  const body = randomBytes(1024 * 1024 + 500), f = join(r.root, 'big.bin')
  writeFileSync(f, body)
  await r.ex.handle({ type: 'read_chunk', requestId: 'a', path: f, offset: 0, length: 5 * 1024 * 1024, authorizedBy: 'approval' })
  const a = r.last() as Extract<ResponseFrame, { type: 'file_chunk' }>
  assert.deepEqual([a.total, a.eof, Buffer.from(a.contentBase64, 'base64').length, a.sha256], [body.length, false, 1024 * 1024, undefined])
  await r.ex.handle({ type: 'read_chunk', requestId: 'b', path: f, offset: 1024 * 1024, length: 1024 * 1024, authorizedBy: 'approval' })
  const b = r.last() as Extract<ResponseFrame, { type: 'file_chunk' }>
  assert.deepEqual([b.eof, b.sha256, Buffer.from(b.contentBase64, 'base64').length], [true, sha(body), 500])
  await r.ex.handle({ type: 'read_chunk', requestId: 'c', path: f, offset: body.length + 1, length: 10, authorizedBy: 'approval' })
  assert.equal(r.last().type, 'file_error')
  mkdirSync(join(r.root, 'd'))
})
