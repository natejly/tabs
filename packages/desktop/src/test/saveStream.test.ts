import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { recordingFiles } from '../main/recordingFiles'
import { disk, fetchToFile, streamToFile } from '../main/saveStream'

const MB = 1_048_576
const inDir = async (fn: (dir: string) => Promise<void>) => { const dir = mkdtempSync(path.join(tmpdir(), 'tabs-save-')); try { await fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) } }
const withFree = async (free: () => number, fn: () => Promise<void>) => { const was = disk.free; disk.free = free; try { await fn() } finally { disk.free = was } }
async function* pieces(n: number) { const b = new Uint8Array(MB).fill(7); for (let i = 0; i < n; i++) yield b }

test('a 300 MB file goes from the server to disk in small pieces', { timeout: 60_000 }, () => inDir(async (dir) => {
  const seen: string[] = []
  const srv = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers.authorization}`)
    if (req.url !== '/api/files/1/blob') { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-length': 300 * MB })
    const b = Buffer.alloc(MB, 7)
    let i = 0
    const more = () => { while (i < 300) { i++; if (!res.write(b)) return void res.once('drain', more) } res.end() }
    more()
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  try {
    const m0 = process.memoryUsage()
    let peak = 0
    const iv = setInterval(() => { const m = process.memoryUsage(); peak = Math.max(peak, m.heapUsed + m.arrayBuffers - m0.heapUsed - m0.arrayBuffers) }, 10)
    const to = path.join(dir, 'film.mov')
    assert.equal(await fetchToFile(to, base, 'tok', '/api/files/1/blob'), 300 * MB)
    clearInterval(iv)
    assert.equal(statSync(to).size, 300 * MB)
    assert.deepEqual(readdirSync(dir), ['film.mov'])
    assert.ok(peak < 120 * MB, `memory grew by ${Math.round(peak / MB)} MB`)
    assert.deepEqual(seen, ['/api/files/1/blob Bearer tok'])
    await assert.rejects(fetchToFile(path.join(dir, 'x'), base, 'tok', '/api/files/none/blob'), /original file is gone/)
    assert.deepEqual(readdirSync(dir), ['film.mov'])
  } finally { srv.closeAllConnections(); srv.close() }
}))

test('a connection that ends on the way, or is not there, is said in plain words; nothing half-written stays', () => inDir(async (dir) => {
  const srv = createServer((_req, res) => { res.writeHead(200, { 'content-length': 10 * MB }); res.write(Buffer.alloc(MB)); setTimeout(() => res.destroy(), 50) })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, to = path.join(dir, 'a.bin')
  try { await assert.rejects(fetchToFile(to, base, 'tok', '/api/files/1/blob'), (e: Error) => e.constructor === Error && /did not arrive whole/.test(e.message)) } finally { srv.closeAllConnections(); await new Promise((ok) => srv.close(ok)) }
  await assert.rejects(fetchToFile(to, base, 'tok', '/api/files/1/blob'), (e: Error) => e.constructor === Error && /can't reach its server/.test(e.message))
  assert.deepEqual(readdirSync(dir), [])
}))

test('while another program has the server\'s port there is no key to send: it is asked for nothing, and the owner reads the same words', () => inDir(async (dir) => {
  let asked = 0
  const srv = createServer((_req, res) => { asked++; res.end('hello') })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  try {
    const no = Promise.reject<string>(new Error("This computer's own server is not running"))
    await assert.rejects(fetchToFile(path.join(dir, 'a.bin'), `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, no, '/api/files/1/blob'), /can't reach its server/)
    assert.equal(asked, 0)
    assert.deepEqual(readdirSync(dir), [])
  } finally { srv.closeAllConnections(); srv.close() }
}))

test('no room: refused at the start when the size is known, stopped on the way when it is not; nothing half-written stays', () => inDir(async (dir) => {
  const to = path.join(dir, 'a.bin')
  await withFree(() => 600 * MB, async () => { await assert.rejects(streamToFile(to, pieces(1), 200 * MB), /disk is nearly full/) })
  let asked = 0
  await withFree(() => (++asked < 3 ? 10_000 * MB : 100 * MB), async () => { await assert.rejects(streamToFile(to, pieces(100)), /disk is nearly full/) })
  assert.ok(asked >= 3)
  await assert.rejects(streamToFile(to, pieces(2), 3 * MB), /did not arrive whole/)
  assert.deepEqual(readdirSync(dir), [])
}))

test('a recording is written as it comes and named when it ends; a full disk stops it and keeps what there is', () => inDir(async (dir) => {
  const on = new Set([7])
  const r = recordingFiles(() => dir, (id) => on.has(id))
  assert.equal(r.write(8, new Uint8Array(3), 'webm'), false, 'not a tab being recorded')
  assert.equal(r.write(7, new Uint8Array(3), 'exe'), false)
  assert.equal(r.write(7, Uint8Array.of(1, 2), 'webm'), true)
  assert.match(readdirSync(dir)[0]!, /\.webm\.part$/)
  on.delete(7) // the tab stopped being watched; the pieces still on their way are kept
  assert.equal(r.write(7, Uint8Array.of(3), 'webm'), true)
  await withFree(() => 0, async () => { assert.equal(r.write(7, Uint8Array.of(4), 'webm'), false) })
  const file = r.finish(7, 30)!
  assert.deepEqual([...readFileSync(file)], [1, 2, 3])
  assert.deepEqual(readdirSync(dir), [path.basename(file)])
  assert.equal(r.finish(7, 30), null, 'nothing left to finish')
}))
