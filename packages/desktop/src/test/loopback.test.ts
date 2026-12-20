import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startLoopback } from '../main/loopback'

test('loopback listener resolves with code and state, shows a close-tab page, then closes', async () => {
  const l = await startLoopback()
  assert.match(l.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  const res = await fetch(`${l.redirectUri}?code=abc&state=xyz`)
  assert.match(await res.text(), /You can close this tab/)
  assert.deepEqual(await l.result, { code: 'abc', state: 'xyz' })
  await assert.rejects(fetch(`${l.redirectUri}?code=again&state=x`)) // one request only
})

test('an error response rejects; other paths 404 and keep waiting', async () => {
  const l = await startLoopback()
  const p = l.result.then(() => '', (e: Error) => e.message)
  assert.equal((await fetch(l.redirectUri.replace('/callback', '/x'))).status, 404)
  await fetch(`${l.redirectUri}?error=access_denied`)
  assert.match(await p, /access_denied/)
})

test('iss is passed on; an error response that carries a state resolves so its iss can be checked', async () => {
  const a = await startLoopback()
  await fetch(`${a.redirectUri}?code=c&state=s&iss=https%3A%2F%2Fas.example`)
  assert.deepEqual(await a.result, { code: 'c', state: 's', iss: 'https://as.example' })
  const b = await startLoopback()
  await fetch(`${b.redirectUri}?error=access_denied&state=s&iss=https%3A%2F%2Fevil.example`)
  assert.deepEqual(await b.result, { code: '', state: 's', error: 'access_denied', iss: 'https://evil.example' })
})

test('times out and closes', async () => {
  const l = await startLoopback(30)
  await assert.rejects(l.result, /timed out/)
  await assert.rejects(fetch(l.redirectUri))
})

test('close() shuts a listener that is no longer wanted', async () => {
  const l = await startLoopback()
  const p = l.result.then(() => '', (e: Error) => e.message)
  l.close()
  assert.match(await p, /restarted/)
  await assert.rejects(fetch(l.redirectUri))
})
