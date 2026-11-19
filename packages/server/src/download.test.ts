import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { IntegrityError, downloadFile, markVerified, verifyPinned } from './download.js'

const body = Buffer.from('hello model bytes'.repeat(1000))
const sha = createHash('sha256').update(body).digest('hex')
const fake = ((async () => new Response(new ReadableStream({ start(c) { c.enqueue(body.subarray(0, 5000)); c.enqueue(body.subarray(5000)); c.close() } }), { headers: { 'content-length': String(body.length) } })) as unknown) as typeof fetch
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'))

test('verified download renames the part and reports progress', async () => {
  const dir = tmp(), dest = path.join(dir, 'sub', 'm.bin'), seen: number[] = []
  await downloadFile({ url: 'x', dest, sha256: sha, fetch: fake, onProgress: (r, t) => { seen.push(r); assert.equal(t, body.length) } })
  assert.deepEqual(fs.readFileSync(dest), body)
  assert.ok(!fs.existsSync(`${dest}.part`))
  assert.equal(seen[0], 0)
  assert.equal(seen.at(-1), body.length)
})
test('checksum mismatch deletes the part, leaves no file and errors', async () => {
  const dir = tmp(), dest = path.join(dir, 'm.bin')
  await assert.rejects(downloadFile({ url: 'x', dest, sha256: '0'.repeat(64), fetch: fake }), /checksum/)
  assert.deepEqual(fs.readdirSync(dir), [])
})
test('HTTP error cleans up; no sha256 keeps the file unchecked', async () => {
  const dir = tmp(), dest = path.join(dir, 'm.bin')
  await assert.rejects(downloadFile({ url: 'x', dest, fetch: (async () => new Response('no', { status: 404 })) as typeof fetch }), /HTTP 404/)
  assert.deepEqual(fs.readdirSync(dir), [])
  await downloadFile({ url: 'x', dest, fetch: fake })
  assert.ok(fs.existsSync(dest))
})
test('a stalled body aborts after idleMs, cleans up, and a retry then succeeds', async () => {
  const dir = tmp(), dest = path.join(dir, 'm.bin')
  const stall = (async () => new Response(new ReadableStream({ start(c) { c.enqueue(body.subarray(0, 100)) } }))) as unknown as typeof fetch
  await assert.rejects(downloadFile({ url: 'x', dest, fetch: stall, idleMs: 50 }), /stalled/)
  assert.deepEqual(fs.readdirSync(dir), [])
  await downloadFile({ url: 'x', dest, sha256: sha, fetch: fake, idleMs: 50 })
  assert.ok(fs.existsSync(dest))
})
test('no response headers aborts after connectMs', async () => {
  const hang = ((_u: unknown, i: RequestInit) => new Promise((_, rej) => i.signal!.addEventListener('abort', () => rej(i.signal!.reason)))) as unknown as typeof fetch
  await assert.rejects(downloadFile({ url: 'x', dest: path.join(tmp(), 'm.bin'), fetch: hang, connectMs: 50 }), /stalled/)
})

test('verifyPinned: download writes a sidecar (fast path), tamper is refused and set aside, missing sidecar re-hashes, unpinned warns once', async () => {
  const dir = tmp(), dest = path.join(dir, 'm.bin')
  await downloadFile({ url: 'x', dest, sha256: sha, fetch: fake })
  assert.equal(JSON.parse(fs.readFileSync(`${dest}.verified`, 'utf8')).sha256, sha)
  await verifyPinned(dest, sha)
  // fast path: with a sidecar that matches size+mtime the bytes are not read (bytes are not re-read)
  fs.writeFileSync(dest, Buffer.alloc(body.length, 1)); markVerified(dest, sha) // sidecar matches current size+mtime
  await verifyPinned(dest, sha)
  // slow path: no sidecar -> hash -> mismatch refuses
  fs.rmSync(`${dest}.verified`)
  await assert.rejects(verifyPinned(dest, sha, 'test model'), (e) => e instanceof IntegrityError && /test model file failed its integrity check/.test(e.message))
  assert.ok(!fs.existsSync(dest) && fs.existsSync(`${dest}.bad`))
  // missing sidecar, good bytes: accepted and sidecar rewritten
  fs.writeFileSync(dest, body)
  await verifyPinned(dest, sha)
  assert.ok(fs.existsSync(`${dest}.verified`))
  // changed file (size differs) invalidates the sidecar
  fs.writeFileSync(dest, 'other')
  await assert.rejects(verifyPinned(dest, sha), IntegrityError)
  // unpinned: allowed, warned once per file
  fs.writeFileSync(dest, body)
  const w: string[] = []
  await verifyPinned(dest, undefined, 'm', (m) => w.push(m))
  await verifyPinned(dest, undefined, 'm', (m) => w.push(m))
  assert.equal(w.length, 1)
})
