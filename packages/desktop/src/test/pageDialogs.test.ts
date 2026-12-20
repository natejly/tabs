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
