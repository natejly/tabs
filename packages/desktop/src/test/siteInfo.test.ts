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

test('blocked kinds: only this origin\'s Block answers', () => {
  const perms = { 'https://a.com': { camera: 'block', microphone: 'allow', geolocation: 'block' }, 'https://b.com': { camera: 'block' } }
  assert.deepEqual(blockedKinds(perms, 'https://a.com'), ['camera', 'geolocation'])
  assert.deepEqual(blockedKinds(perms, 'https://c.com'), [])
})
