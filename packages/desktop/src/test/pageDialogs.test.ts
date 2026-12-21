import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authTitle, errCode, failHost } from '../shared/pageDialogs'

test('errCode reads the Chrome code from an Electron description', () => {
  assert.equal(errCode('net::ERR_NAME_NOT_RESOLVED'), 'ERR_NAME_NOT_RESOLVED')
  assert.equal(errCode('something else'), '')
})
test('failHost and authTitle', () => {
  assert.equal(failHost('https://a.example:8080/x'), 'a.example:8080')
  assert.equal(failHost('not a url'), '')
  assert.equal(authTitle({ host: 'a.example', isProxy: false, realm: 'Admin' }), 'a.example requires a username and password (Admin)')
  assert.equal(authTitle({ host: 'p:3128', isProxy: true }), 'The proxy p:3128 requires a username and password')
})

import { authStatus, dialogHeading, makeDialogGuard } from '../shared/pageDialogs'
test('dialogHeading names the origin', () => {
  assert.equal(dialogHeading('https://a.example:8080/x'), 'a.example:8080 says')
  assert.equal(dialogHeading('file:///x.html'), 'This page says')
  assert.equal(dialogHeading('nope'), 'This page says')
})
test('dialog guard offers prevent-more on a quick second dialog, then hides until reset', () => {
  let t = 1000
  const g = makeDialogGuard(() => t, 10_000)
  assert.deepEqual(g.open(), { hide: false, offer: false })
  t += 2000
  assert.deepEqual(g.open(), { hide: false, offer: true })
  t += 20_000
  assert.deepEqual(g.open(), { hide: false, offer: false })
  g.suppress()
  assert.deepEqual(g.open(), { hide: true, offer: false })
  g.reset()
  assert.deepEqual(g.open(), { hide: false, offer: false })
})
test('authStatus is one short line', () => {
  assert.equal(authStatus({ host: 'a.example', isProxy: false, realm: 'Admin\nzone' }), 'a.example asked for a username and password (Admin zone); the owner signs in, you cannot')
})
