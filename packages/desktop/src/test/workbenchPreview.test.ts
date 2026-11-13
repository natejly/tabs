import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findPreviewUrls, isPreviewNav, isPreviewOrigin, parsePreviewUrl, PREVIEW_REFUSAL } from '../shared/previewUrl'
import { guardAttach, isAppRequest, previewPartition } from '../main/previewGuard'

test('origin allowlist: loopback http only', () => {
  for (const ok of ['http://localhost', 'http://localhost:5173/a?b#c', 'http://127.0.0.1:3000', 'http://[::1]:8080/x']) assert.equal(isPreviewOrigin(ok), true, ok)
  for (const bad of [
    'https://localhost:3000', 'http://example.com', 'http://localhost.evil.com', 'http://127.0.0.1.evil.com:3000', 'http://evil.com/localhost',
    'http://user:pw@localhost:3000', 'http://localhost@evil.com', 'http://0.0.0.0:3000', 'file:///etc/passwd', 'canvas://c/a/1', 'javascript:alert(1)', 'about:blank', '', 'not a url',
  ]) assert.equal(isPreviewOrigin(bad), false, bad)
  assert.equal(isPreviewNav('about:blank'), true)
  assert.equal(isPreviewNav('https://example.com'), false)
})

test('parsePreviewUrl normalises typed input and refuses the rest', () => {
  assert.deepEqual(parsePreviewUrl('localhost:3000'), { ok: true, url: 'http://localhost:3000/' })
  assert.deepEqual(parsePreviewUrl(':5173'), { ok: true, url: 'http://localhost:5173/' })
  assert.deepEqual(parsePreviewUrl('3000'), { ok: true, url: 'http://localhost:3000/' })
  assert.deepEqual(parsePreviewUrl(' http://0.0.0.0:8000/x '), { ok: true, url: 'http://127.0.0.1:8000/x' })
  assert.deepEqual(parsePreviewUrl('https://example.com'), { ok: false, reason: PREVIEW_REFUSAL })
  assert.deepEqual(parsePreviewUrl('example.com'), { ok: false, reason: PREVIEW_REFUSAL })
  assert.equal(parsePreviewUrl('http://localhost:99999').ok, false)
})

test('findPreviewUrls pulls server URLs out of a reply', () => {
  const t = 'Dev server is up at http://localhost:5173/, also (http://127.0.0.1:3000/app?x=1). Python says http://0.0.0.0:8000. See https://example.com and http://localhost.evil.com/x and http://localhost:3000x.'
  assert.deepEqual(findPreviewUrls(t), ['http://localhost:5173/', 'http://127.0.0.1:3000/app?x=1', 'http://127.0.0.1:8000/'])
  assert.deepEqual(findPreviewUrls('Visit http://localhost:3000. Then http://localhost:3000 again'), ['http://localhost:3000/'])
  assert.deepEqual(findPreviewUrls('nothing here'), [])
})

test('guardAttach strips preload and forces the secure preferences', () => {
  const prefs: Record<string, unknown> = { preload: '/x.js', nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false }
  const params = { src: 'http://localhost:3000/', partition: 'persist:app' }
  assert.equal(guardAttach(prefs, params), true)
  assert.equal('preload' in prefs, false)
  assert.equal(prefs['nodeIntegration'], false)
  assert.equal(prefs['contextIsolation'], true)
  assert.equal(prefs['sandbox'], true)
  assert.equal(prefs['webSecurity'], true)
  assert.equal(params.partition, 'preview-shared')
  assert.equal(guardAttach({}, { src: 'https://example.com' }), false)
  assert.equal(guardAttach({}, {}), false)
})

test('partitions are in-memory preview-* only', () => {
  assert.equal(previewPartition('preview-bot_1'), 'preview-bot_1')
  for (const bad of ['persist:preview-x', 'default', undefined, 'preview-', 'preview-a b']) assert.equal(previewPartition(bad), 'preview-shared')
})

test('isAppRequest matches the Boathouse server origin only', () => {
  assert.equal(isAppRequest('http://localhost:4000/api/x', ['http://localhost:4000']), true)
  assert.equal(isAppRequest('http://localhost:4001/', ['http://localhost:4000']), false)
  assert.equal(isAppRequest('garbage', ['http://localhost:4000']), false)
})
