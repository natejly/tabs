import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RfbClientFilter } from './rfb-filter.js'

const hello = [Buffer.from('RFB 003.008\n'), Buffer.from([1]), Buffer.from([1])] // version, security None, ClientInit
const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 65])
const ptr = Buffer.from([5, 1, 0, 10, 0, 20])
const upd = Buffer.from([3, 0, 0, 0, 0, 0, 5, 0, 5, 0])
const pix = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.alloc(16)])
const enc = (n: number) => Buffer.concat([Buffer.from([2, 0, 0, n]), Buffer.alloc(4 * n)])
const cut = (s: string) => Buffer.concat([Buffer.from([6, 0, 0, 0, 0, 0, 0, s.length]), Buffer.from(s)])

function run(allow: boolean, chunks: Buffer[]) {
  const f = new RfbClientFilter(() => allow)
  const out: Buffer[] = []
  let closed: string | undefined
  for (const c of chunks) {
    const r = f.push(c)
    out.push(...r.forward)
    if (r.close) { closed = r.close; break }
  }
  return { out: Buffer.concat(out), closed }
}

test('view-only: handshake and read messages pass; key, pointer and cut text are dropped whole', () => {
  const r = run(false, [...hello, pix, enc(3), key, upd, ptr, cut('hello'), upd])
  assert.equal(r.closed, undefined)
  assert.deepEqual(r.out, Buffer.concat([...hello, pix, enc(3), upd, upd]))
})

test('control on: input messages pass', () => {
  const r = run(true, [...hello, key, ptr, cut('hi')])
  assert.deepEqual(r.out, Buffer.concat([...hello, key, ptr, cut('hi')]))
})

test('messages split at every byte boundary give the same result', () => {
  const all = Buffer.concat([...hello, pix, enc(2), key, upd, ptr, cut('abc'), upd])
  const bytes = [...all].map((b) => Buffer.from([b]))
  assert.deepEqual(run(false, bytes).out, run(false, [all]).out)
  assert.deepEqual(run(false, bytes).out, Buffer.concat([...hello, pix, enc(2), upd, upd]))
})

test('input is judged when the message completes, so a mid-stream toggle takes effect', () => {
  let on = false
  const f = new RfbClientFilter(() => on)
  for (const c of hello) f.push(c)
  assert.equal(Buffer.concat(f.push(key).forward).length, 0)
  on = true
  assert.deepEqual(Buffer.concat(f.push(key).forward), key)
})

test('extended clipboard (negative length) is framed correctly and dropped in view-only', () => {
  const ext = Buffer.concat([Buffer.from([6, 0, 0, 0, 0xff, 0xff, 0xff, 0xfc]), Buffer.from([1, 2, 3, 4])]) // length -4
  const r = run(false, [...hello, ext, upd])
  assert.equal(r.closed, undefined)
  assert.deepEqual(r.out, Buffer.concat([...hello, upd]))
})

test('fails closed: unknown message type, bad client version, non-None security, absurd lengths', () => {
  assert.match(run(false, [...hello, Buffer.from([99])]).closed ?? '', /unknown/)
  assert.match(run(false, [Buffer.from('HTTP/1.1 200 \n')]).closed ?? '', /version/)
  assert.match(run(false, [Buffer.from('RFB 003.008\n'), Buffer.from([2])]).closed ?? '', /security/)
  assert.match(run(false, [...hello, Buffer.from([2, 0, 0xff, 0xff])]).closed ?? '', /encodings/)
  assert.match(run(true, [...hello, Buffer.from([6, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff])]).closed ?? '', /cut text/)
})
