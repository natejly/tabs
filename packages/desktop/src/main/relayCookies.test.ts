// H5 (audit 1115): the expire-now form chromeimport's removeSites sends (cookies.ts:16, no `secure`) becomes an http:// remove URL.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromCdpCookie, toCdpCookie } from './botRelayShim'

test('revoking a Secure cookie through the relay keeps the https scheme', () => {
  // What the Bot partition holds (a typical Secure session cookie) as Storage.getCookies reports it...
  const live = toCdpCookie({ name: 'sid', value: 'v', domain: '.example.com', path: '/', secure: true, httpOnly: true, session: false, expirationDate: 2e9, sameSite: 'lax' })
  // ...and exactly what removeSites sends back for it (chromeimport/cookies.ts:16).
  const d = fromCdpCookie({ name: live.name, value: '', domain: live.domain, path: live.path, expires: 1 })
  assert.ok(d && 'remove' in d)
  console.log(`remove url = ${(d as { remove: { url: string } }).remove.url}`)
  assert.match((d as { remove: { url: string } }).remove.url, /^https:/, 'Secure cookie removal is sent with an http:// URL')
})

test('an expire-now cookie of unknown scheme is removed under https and http; a known Secure one under https only', () => {
  const unknown = fromCdpCookie({ name: 'a', value: '', domain: '.example.com', path: '/', expires: 1 }) as { remove: { url: string; alt?: string } }
  assert.deepEqual([unknown.remove.url, unknown.remove.alt], ['https://example.com/', 'http://example.com/'])
  const secure = fromCdpCookie({ name: 'a', value: '', domain: '.example.com', path: '/', secure: true, expires: 1 }) as { remove: { alt?: string } }
  assert.equal(secure.remove.alt, undefined)
})
