import assert from 'node:assert/strict'
import test from 'node:test'
import { capCache, faviconDataUrl, faviconOrigin, fetchFavicon, FAVICON_MAX, firstFavicon } from './favicon'

const png = new Uint8Array([137, 80, 78, 71])
const res = (body: Uint8Array | null, type: string | null, extra: { ok?: boolean; length?: string } = {}) => ({
  ok: extra.ok ?? true,
  headers: { get: (n: string) => (n === 'content-type' ? type : n === 'content-length' ? (extra.length ?? null) : null) },
  body: body ? new ReadableStream<Uint8Array>({ start(c) { c.enqueue(body); c.close() } }) : null,
})

test('only http(s) icon addresses without credentials are taken, first usable wins', () => {
  assert.equal(firstFavicon(['data:image/png;base64,AA', 'file:///x.ico', 'https://u:p@a.test/f.ico', 'https://a.test/f.ico', 'https://b.test/g.ico']), 'https://a.test/f.ico')
  assert.equal(firstFavicon(['javascript:alert(1)', 'blob:https://a.test/x']), null)
  assert.equal(firstFavicon('nope'), null)
  assert.equal(faviconOrigin('https://www.a.test/x?y#z'), 'https://www.a.test')
  assert.equal(faviconOrigin('about:blank'), null)
})

test('type must be image/*, size 1..64KB', () => {
  assert.match(faviconDataUrl('image/png', png)!, /^data:image\/png;base64,/)
  assert.match(faviconDataUrl('IMAGE/X-ICON; charset=x', png)!, /^data:image\/x-icon;base64,/)
  assert.equal(faviconDataUrl('text/html', png), null)
  assert.equal(faviconDataUrl('application/octet-stream', png), null)
  assert.match(faviconDataUrl('image/png;base64,evil', png)!, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/) // params are dropped, not trusted
  assert.equal(faviconDataUrl(null, png), null)
  assert.equal(faviconDataUrl('image/png', new Uint8Array(0)), null)
  assert.equal(faviconDataUrl('image/png', new Uint8Array(FAVICON_MAX + 1)), null)
  assert.notEqual(faviconDataUrl('image/png', new Uint8Array(FAVICON_MAX)), null)
})

test('fetchFavicon refuses bad schemes, failures, oversize and wrong types, and never throws', async () => {
  let called = 0
  const ok = async () => { called++; return res(png, 'image/png') }
  assert.match((await fetchFavicon(ok, 'https://a.test/f.ico'))!, /^data:image\/png/)
  assert.equal(called, 1)
  for (const bad of ['file:///etc/passwd', 'data:image/png;base64,AA', 'javascript:1', 'ftp://a.test/f.ico']) assert.equal(await fetchFavicon(ok, bad), null)
  assert.equal(called, 1, 'a refused scheme is never requested')
  assert.equal(await fetchFavicon(async () => res(png, 'text/html'), 'https://a.test/'), null)
  assert.equal(await fetchFavicon(async () => res(png, 'image/png', { ok: false }), 'https://a.test/'), null)
  assert.equal(await fetchFavicon(async () => res(png, 'image/png', { length: String(FAVICON_MAX + 1) }), 'https://a.test/'), null)
  assert.equal(await fetchFavicon(async () => res(new Uint8Array(FAVICON_MAX + 1), 'image/png'), 'https://a.test/'), null, 'a body over the cap with no length header')
  assert.equal(await fetchFavicon(async () => { throw new Error('net') }, 'https://a.test/'), null)
})

test('a request that hangs is aborted at the timeout', async () => {
  const t0 = Date.now()
  const out = await fetchFavicon((_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), 'https://a.test/f.ico')
  assert.equal(out, null)
  assert.ok(Date.now() - t0 >= 4900 && Date.now() - t0 < 7000)
})

test('capCache drops the oldest', () => {
  const m = new Map([['a', '1'], ['b', '2'], ['c', '3']])
  capCache(m, 2)
  assert.deepEqual([...m.keys()], ['b', 'c'])
})
