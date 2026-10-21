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

test('older protocol versions are refused (3.3 has no security byte, which would shift every later message)', () => {
  for (const v of ['RFB 003.003\n', 'RFB 003.007\n', 'RFB 003.889\n']) assert.match(run(false, [Buffer.from(v), Buffer.from([1]), Buffer.from([1])]).closed ?? '', /version/)
})

// ---- fuzz: an independent strict parser judges what the filter lets through ----
let seed = 0x9e3779b9
const rnd = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0), seed % n)
const bytes = (n: number) => Buffer.from(Array.from({ length: n }, () => rnd(256)))

/** Frames a post-handshake stream by the RFB spec. Returns the message types, or 'bad' if anything does not frame. */
function frame(b: Buffer): number[] | 'bad' {
  const types: number[] = []
  for (let i = 0; i < b.length;) {
    const t = b[i]
    let len: number
    if (t === 0) len = 20
    else if (t === 2) { if (i + 4 > b.length) return 'bad'; len = 4 + 4 * b.readUInt16BE(i + 2) }
    else if (t === 3) len = 10
    else if (t === 4) len = 8
    else if (t === 5) len = 6
    else if (t === 6) { if (i + 8 > b.length) return 'bad'; len = 8 + Math.abs(b.readInt32BE(i + 4)) }
    else return 'bad'
    if (i + len > b.length) return 'bad'
    types.push(t); i += len
  }
  return types
}

const randomMsg = (): Buffer => {
  switch (rnd(8)) {
    case 0: return Buffer.concat([Buffer.from([0, 0, 0, 0]), bytes(16)])
    case 1: { const n = rnd(6); return Buffer.concat([Buffer.from([2, 0, 0, n]), bytes(4 * n)]) }
    case 2: return Buffer.concat([Buffer.from([3]), bytes(9)])
    case 3: return Buffer.concat([Buffer.from([4]), bytes(7)])
    case 4: return Buffer.concat([Buffer.from([5]), bytes(5)])
    case 5: { const n = rnd(40); return Buffer.concat([Buffer.from([6, 0, 0, 0, 0, 0, 0, n]), bytes(n)]) }
    case 6: { const n = rnd(40); const l = Buffer.alloc(4); l.writeInt32BE(-n); return Buffer.concat([Buffer.from([6, 0, 0, 0]), l, bytes(n)]) } // extended clipboard
    default: return bytes(1 + rnd(30)) // junk
  }
}
const split = (b: Buffer): Buffer[] => {
  const out: Buffer[] = []
  for (let i = 0; i < b.length;) { const n = 1 + rnd(24); out.push(b.subarray(i, i + n)); i += n }
  return out
}

test('fuzz: view-only output always frames cleanly, holds no input message, and does not depend on how the bytes were chunked', () => {
  for (let round = 0; round < 3000; round++) {
    const body = Buffer.concat(Array.from({ length: 1 + rnd(12) }, randomMsg))
    const stream = Buffer.concat([...hello, body])
    const whole = run(false, [stream])
    const chunked = run(false, split(stream))
    assert.deepEqual(chunked.out, whole.out, 'chunking changed the result')
    assert.equal(chunked.closed, whole.closed)
    const tail = whole.out.subarray(hello[0].length + 2)
    const types = frame(tail)
    // A close mid-message may leave nothing half-forwarded: every forwarded byte belongs to a complete message.
    assert.notEqual(types, 'bad', `output did not frame (round ${round})`)
    for (const t of types as number[]) assert.ok(t === 0 || t === 2 || t === 3, `type ${t} leaked in view-only (round ${round})`)
  }
})

test('fuzz: in control mode the input messages that pass are exactly the ones the spec framing finds in the sent stream', () => {
  for (let round = 0; round < 1500; round++) {
    const msgs = Array.from({ length: 1 + rnd(10) }, () => { let m = randomMsg(); while (frame(m) === 'bad') m = randomMsg(); return m })
    const stream = Buffer.concat([...hello, ...msgs])
    const r = run(true, split(stream))
    assert.equal(r.closed, undefined, 'valid messages must not close')
    assert.deepEqual(r.out, stream)
  }
})

test('fuzz: pure random bytes after the handshake never forward a message the strict parser cannot frame, and never smuggle input in view-only', () => {
  for (let round = 0; round < 3000; round++) {
    const noise = bytes(1 + rnd(200))
    const r = run(false, [...hello, ...split(noise)])
    const types = frame(r.out.subarray(hello[0].length + 2))
    assert.notEqual(types, 'bad')
    for (const t of types as number[]) assert.ok(t <= 3)
  }
})
