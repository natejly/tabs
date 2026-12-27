import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockedKinds, siteInfo } from '../shared/siteInfo'

test('site info: https secure, plain http labelled, localhost not, other schemes none', () => {
  assert.equal(siteInfo('https://www.example.com/a')?.kind, 'secure')
  assert.equal(siteInfo('https://www.example.com/a')?.host, 'example.com')
  assert.equal(siteInfo('http://example.com')?.label, 'Not secure')
  assert.equal(siteInfo('http://localhost:3000/x')?.label, null)
  assert.equal(siteInfo('http://127.0.0.1:8080')?.kind, 'local')
  assert.equal(siteInfo('http://app.localhost')?.kind, 'local')
  assert.equal(siteInfo('file:///a'), null)
  assert.equal(siteInfo('nonsense'), null)
})

test('site info: a page that did not load is never called secure, and an untrusted certificate says so', () => {
  assert.deepEqual(siteInfo('https://bank.example/a', 'cert'), { kind: 'insecure', origin: 'https://bank.example', host: 'bank.example', label: 'Not secure', connection: 'The certificate is not trusted' })
  assert.deepEqual(siteInfo('https://no-such-site.invalid/', 'failed'), { kind: 'failed', origin: 'https://no-such-site.invalid', host: 'no-such-site.invalid', label: null, connection: 'This page did not load' })
  assert.equal(siteInfo('file:///a', 'failed'), null)
})

test('blocked kinds: only this origin\'s Block answers', () => {
  const perms = { 'https://a.com': { camera: 'block', microphone: 'allow', geolocation: 'block' }, 'https://b.com': { camera: 'block' } }
  assert.deepEqual(blockedKinds(perms, 'https://a.com'), ['camera', 'geolocation'])
  assert.deepEqual(blockedKinds(perms, 'https://c.com'), [])
})
