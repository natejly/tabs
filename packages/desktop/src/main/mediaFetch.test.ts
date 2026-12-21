import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchMedia, isFetchableMedia } from './mediaFetch'

const ses = (body: Uint8Array, headers: Record<string, string> = {}, ok = true) => ({ fetch: async () => new Response(body as BodyInit, { status: ok ? 200 : 404, headers }) }) as never
test('http(s) only', () => { assert.equal(isFetchableMedia('https://a.test/x.png'), true); assert.equal(isFetchableMedia('file:///x.png'), false); assert.equal(isFetchableMedia('data:image/png;base64,AA'), false) })
test('returns bytes and type; refuses over the cap, errors and other schemes', async () => {
  const r = await fetchMedia(ses(new Uint8Array([1, 2, 3]), { 'content-type': 'image/png' }), 'https://a.test/x.png')
  assert.deepEqual([r?.mimeType, [...r!.data]], ['image/png', [1, 2, 3]])
  assert.equal(await fetchMedia(ses(new Uint8Array(10)), 'https://a.test/x', 5), null)
  assert.equal(await fetchMedia(ses(new Uint8Array(1), {}, false), 'https://a.test/x'), null)
  assert.equal(await fetchMedia(ses(new Uint8Array(1)), 'ftp://a.test/x'), null)
})
