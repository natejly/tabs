import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeLink } from './nativeLink'

const ID = '0198c2f0-1111-7222-8333-444455556666'
test('a session id becomes the link of its own app', () => {
  assert.equal(nativeLink('claude-code', ID), `claude://resume?session=${ID}`)
  assert.equal(nativeLink('codex', ID), `codex://threads/${ID}`)
})
test('anything but a plain id or a known engine gives no link', () => {
  for (const id of [undefined, '', 'last', `${ID}&x=1`, `${ID}/../new`, `${ID}\n`, { toString: () => ID }]) assert.equal(nativeLink('codex', id), undefined)
  for (const e of [undefined, 'cursor', 'constructor']) assert.equal(nativeLink(e, ID), undefined)
})
