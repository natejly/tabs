import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConnectLink } from '../renderer/src/lib/connect'
import { openAppNext, takeOpenApp } from '../renderer/src/lib/tour'

test('parseConnectLink: boathouse://connect/<id> only', () => {
  assert.equal(parseConnectLink('boathouse://connect/google'), 'google')
  assert.equal(parseConnectLink('boathouse://connect/mcp%3Aacme/'), 'mcp:acme')
  for (const bad of ['boathouse://pair?url=x', 'boathouse://connect/', 'boathouse://connect/a/b', 'https://connect/google', 'meeting:abc']) assert.equal(parseConnectLink(bad), null)
})

test('openAppNext hand-off is read once and carries the connect flag', () => {
  openAppNext('google', true)
  assert.deepEqual(takeOpenApp(), { id: 'google', connect: true })
  assert.equal(takeOpenApp(), null)
})
