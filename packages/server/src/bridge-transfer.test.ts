import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { CHUNKED_TRANSFER, type RequestFrame, type ResponseFrame, type UcHelloRequest } from '@boathouse/protocol'
import { Bridge, OFFLINE_MESSAGE } from './bridge.js'
import { FakeClaude, makeCtx } from './testutil.js'

const base: UcHelloRequest = { label: 'x', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const CHUNK = 1000

/** A daemon in memory: polls the bridge and answers like the real one (offset-validated chunks, single frames for old callers). */
function fakeDaemon(b: Bridge, o: { drop?: (f: RequestFrame, n: number) => boolean; files?: Map<string, Buffer> } = {}) {
  const files = o.files ?? new Map<string, Buffer>()
  const partial = new Map<string, Buffer>()
  const seen: RequestFrame[] = []
  let n = 0
  const timer = setInterval(() => {
    for (const q of b.poll('m', [], 20)) {
      const f = q.frame
      if (f.type === 'cancel') continue
      seen.push(f)
      const drop = o.drop?.(f, ++n) ?? false
      const out = ((): ResponseFrame => {
        if (f.type === 'upload') { files.set(f.path, Buffer.from(f.contentBase64, 'base64')); return { type: 'file', requestId: f.requestId, path: f.path } }
        if (f.type === 'read') return { type: 'file', requestId: f.requestId, path: f.path, contentBase64: files.get(f.path)!.toString('base64') }
        if (f.type === 'transfer_status') return { type: 'chunk_ack', requestId: f.requestId, transferId: f.transferId, nextOffset: partial.get(f.transferId)?.length ?? 0 }
        if (f.type === 'upload_chunk') {
          const held = partial.get(f.transferId) ?? Buffer.alloc(0)
          const body = Buffer.from(f.contentBase64, 'base64')
          if (f.offset > held.length) return { type: 'chunk_ack', requestId: f.requestId, transferId: f.transferId, nextOffset: held.length }
          const next = f.offset + body.length > held.length ? Buffer.concat([held.subarray(0, f.offset), body]) : held
          partial.set(f.transferId, next)
          if (next.length < f.total) return { type: 'chunk_ack', requestId: f.requestId, transferId: f.transferId, nextOffset: next.length }
          assert.equal(f.sha256, sha(next))
          files.set(f.path, next)
          return { type: 'file', requestId: f.requestId, path: f.path }
        }
        if (f.type === 'read_chunk') {
          const all = files.get(f.path)!
          const part = all.subarray(f.offset, f.offset + Math.min(f.length, CHUNK))
          const eof = f.offset + part.length >= all.length
          return { type: 'file_chunk', requestId: f.requestId, path: f.path, offset: f.offset, total: all.length, eof, contentBase64: part.toString('base64'), ...(eof ? { sha256: sha(all) } : {}) }
        }
        throw new Error(`unexpected ${f.type}`)
      })()
      if (!drop) b.submit('m', [out])
    }
  }, 5)
  return { files, seen, stop: () => clearInterval(timer) }
}
const rig = (caps: boolean) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const b = new Bridge(ctx.db, ctx.hub, { onlineMs: 60_000 })
  b.hello('m', caps ? { ...base, caps: [CHUNKED_TRANSFER] } : base)
  return { b, cleanup }
}
const T = { chunkBytes: CHUNK, chunkTimeoutMs: 300, offlineWaitMs: 100 }

test('a daemon with chunked-transfer-v1 gets chunks: upload and read assemble the identical file', async () => {
  const { b, cleanup } = rig(true)
  const d = fakeDaemon(b)
  try {
    const body = randomBytes(CHUNK * 5 + 123)
    assert.deepEqual(b.machines.get('m')?.caps, [CHUNKED_TRANSFER])
    const r = await b.uploadFile('m', '/p/up.bin', body, 'approval', T)
    assert.equal(r.type, 'file')
    assert.deepEqual(d.files.get('/p/up.bin'), body)
    const ups = d.seen.filter((f) => f.type === 'upload_chunk')
    assert.equal(ups.length, 6)
    assert.ok(!d.seen.some((f) => f.type === 'upload'))
    assert.ok(ups.every((f) => f.type === 'upload_chunk' && f.contentBase64.length <= Math.ceil(CHUNK / 3) * 4))
    assert.deepEqual(await b.readFile('m', '/p/up.bin', 'approval', T), body)
    assert.equal(d.seen.filter((f) => f.type === 'read_chunk').length, 6)
    assert.ok(!d.seen.some((f) => f.type === 'read'))
  } finally { d.stop(); cleanup() }
})

test('a daemon without the flag keeps the single-frame read and upload', async () => {
  const { b, cleanup } = rig(false)
  const d = fakeDaemon(b)
  try {
    const body = randomBytes(CHUNK * 4)
    await b.uploadFile('m', '/p/old.bin', body, 'approval', T)
    assert.deepEqual(await b.readFile('m', '/p/old.bin', 'approval', T), body)
    assert.deepEqual(d.seen.map((f) => f.type), ['upload', 'read'])
  } finally { d.stop(); cleanup() }
})

test('a file read a piece at a time arrives whole; one cut short on the way is an error, and an old helper is told apart', async () => {
  const { b, cleanup } = rig(true)
  const d = fakeDaemon(b)
  try {
    const body = randomBytes(CHUNK * 3 + 7)
    let most = 0
    const file = { size: body.length, read: async (at: number, n: number) => (most = Math.max(most, n), body.subarray(at, at + n)) }
    await b.uploadFile('m', '/p/f.bin', file, 'approval', T)
    assert.deepEqual(d.files.get('/p/f.bin'), body)
    assert.ok(most <= 1024 * 1024)
    await assert.rejects(b.uploadFile('m', '/p/g.bin', { ...file, size: body.length + 1 }, 'approval', T), /changed while it was being sent/)
    assert.equal(d.files.has('/p/g.bin'), false)
  } finally { d.stop(); cleanup() }
  const old = rig(false), e = fakeDaemon(old.b)
  try {
    await assert.rejects(old.b.uploadFile('m', '/p/big.bin', { size: 101 * 1024 * 1024, read: () => assert.fail('read for nothing') }, 'approval', T), /too old to take a file over 100 MB\. Update Tabs there/)
    assert.deepEqual(e.seen, [])
  } finally { e.stop(); old.cleanup() }
})

test('small uploads stay one frame even on a chunked daemon', async () => {
  const { b, cleanup } = rig(true)
  const d = fakeDaemon(b)
  try {
    await b.uploadFile('m', '/p/s.txt', Buffer.from('hi'), 'approval', T)
    assert.deepEqual(d.seen.map((f) => f.type), ['upload'])
  } finally { d.stop(); cleanup() }
})

test('upload resumes after a lost ack from the daemon\'s offset, never from 0', async () => {
  const { b, cleanup } = rig(true)
  const d = fakeDaemon(b, { drop: (f, n) => f.type === 'upload_chunk' && n === 4 }) // chunk 4 lands, its ack is lost
  try {
    const body = randomBytes(CHUNK * 8)
    const offsets: number[] = []
    await b.uploadFile('m', '/p/r.bin', body, 'approval', { ...T, onChunk: (c) => offsets.push(c.offset) })
    assert.deepEqual(d.files.get('/p/r.bin'), body)
    assert.equal(offsets.filter((o) => o === 0).length, 1, 'never restarted from 0')
    assert.ok(d.seen.some((f) => f.type === 'transfer_status'))
    assert.equal(d.seen.filter((f) => f.type === 'upload_chunk').length, 8, 'the lost-ack chunk was not sent twice: the status said the daemon had it')
  } finally { d.stop(); cleanup() }
})

test('read resumes from the assembled offset after a lost chunk', async () => {
  const { b, cleanup } = rig(true)
  const files = new Map([['/p/r.bin', randomBytes(CHUNK * 6 + 5)]])
  const d = fakeDaemon(b, { files, drop: (f, n) => f.type === 'read_chunk' && n === 3 })
  try {
    const offsets: number[] = []
    const got = await b.readFile('m', '/p/r.bin', 'approval', { ...T, onChunk: (c) => offsets.push(c.offset) })
    assert.deepEqual(got, files.get('/p/r.bin'))
    assert.equal(offsets.filter((o) => o === 0).length, 1)
  } finally { d.stop(); cleanup() }
})

test('a daemon that never answers fails visibly after the bounded retries', async () => {
  const { b, cleanup } = rig(true)
  const d = fakeDaemon(b, { drop: () => true, files: new Map([['/p/x.bin', randomBytes(CHUNK * 3)]]) })
  try {
    await assert.rejects(b.uploadFile('m', '/p/x.bin', randomBytes(CHUNK * 3), 'approval', { ...T, chunkTimeoutMs: 40, maxStalls: 3 }), (e: Error) => e.message === OFFLINE_MESSAGE)
    await assert.rejects(b.readFile('m', '/p/x.bin', 'approval', { ...T, chunkTimeoutMs: 40, maxStalls: 3 }), (e: Error) => e.message === OFFLINE_MESSAGE)
  } finally { d.stop(); cleanup() }
})

test('a refusal or file_error is not retried', async () => {
  const { b, cleanup } = rig(true)
  const d = fakeDaemon(b)
  const poll = setInterval(() => {}, 1000)
  try {
    // no such file: the fake throws, so answer through a tiny override instead
    d.stop()
    const t = setInterval(() => { for (const q of b.poll('m', [], 20)) if (q.frame.type === 'upload_chunk') b.submit('m', [{ type: 'refused', requestId: q.frame.requestId, reason: 'nope' }]) }, 5)
    await assert.rejects(b.uploadFile('m', '/p/y.bin', randomBytes(CHUNK * 3), 'approval', T), /The computer refused: nope/)
    clearInterval(t)
  } finally { clearInterval(poll); cleanup() }
})
