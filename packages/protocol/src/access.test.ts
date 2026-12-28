import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endedAt, isTailnetName } from './access.js'

test('endedAt: by the machine id or by a name of one that came in by itself, the last time counts, and one that is back in has access', () => {
  const at = (revoked: string[][], inside: string[][] = [], more: object = {}) => endedAt({ machineId: 'm1', hosts: ['box.t.ts.net'], ...more }, { revoked, revokedAt: revoked.map((_, i) => 10 * (i + 1)), inside })
  assert.equal(at([['m1'], ['m1', 'x']]), 20)
  assert.equal(at([['m2']]), undefined)
  assert.equal(at([['m1']], [['m1']]), undefined)
  assert.equal(at([['link', 'box.t.ts.net']]), undefined) // a link for coding sessions
  assert.equal(at([['own', 'box.t.ts.net', 'n1CNTRL']]), 10)
  assert.equal(at([['m1', 'other.t.ts.net']], [], { shared: true }), undefined) // the copy with the same id
  assert.equal(endedAt({ machineId: 'm1', hosts: [] }, { revoked: [['m1']], inside: [] }), 0) // a server that does not say when
})

test('isTailnetName: what Tailscale calls a computer is no id a computer may give itself', () => {
  for (const id of ['100.64.0.1', 'fd7a:115c:a1e0::5', 'mac.tail.ts.net', 'mac.tail.ts.net.', 'nAbCNTRL']) assert.ok(isTailnetName(id), id)
  for (const id of ['3f0e6a52-6c0e-4e6e-9f7e-0d6b2f5b7a11', 'm1', 'mac.local', 'box-4000']) assert.ok(!isTailnetName(id), id)
})
