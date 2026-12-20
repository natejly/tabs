import assert from 'node:assert/strict'
import { test } from 'node:test'
import { siteInfo } from '../shared/siteInfo'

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
