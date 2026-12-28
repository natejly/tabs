import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endedAt, isTailnetName, oneComputer, withNames, type Access } from './access.js'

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

const IP = '100.64.0.5', NAME = 'box.t.ts.net'
test('endedAt with `ended`: its id, or an address of it whatever it says of itself; what only `revoked` has is a link, or left by itself', () => {
  const at = (names: string[][], c: object = {}, more: Partial<Access> = {}) => endedAt({ machineId: 'm1', hosts: [IP], ...c }, { ended: names.map((n, i) => ({ names: n, at: 10 * (i + 1) })), revoked: [], inside: [], ...more })
  assert.equal(at([['m1'], ['m1', '100.64.0.9']]), 20)
  assert.equal(at([['row', 'm1', '100.64.0.9']]), 10) // it was in through a linked server only
  assert.equal(at([['m1', IP]], { machineId: undefined }), 10)
  assert.equal(at([['m1', IP]], { machineId: 'another' }), 10) // what it says now changes nothing
  assert.equal(at([['m2', '100.64.0.9']]), undefined)
  assert.equal(at([], {}, { revoked: [['m1', IP]], revokedAt: [5] }), undefined)
  assert.equal(at([['m1', IP]], {}, { inside: [['m1', IP]], full: ['m1'] }), undefined)
  assert.equal(at([['was', 'm1', IP]], {}, { inside: [['m1', IP]], full: [] }), 10) // back with a code for less
  assert.equal(at([['old', IP]], { machineId: undefined }, { inside: [['m1', IP]], full: ['m1'] }), undefined) // in under another id
  assert.equal(at([['m1', IP]], { machineId: undefined }, { inside: [['link', IP]], full: [] }), 10) // its link for coding sessions is still there
  assert.equal(at([['m1', IP]], { hosts: ['100.64.0.6'], shared: true }), undefined) // a copy of its data folder
  assert.equal(at([['m1']], { hosts: ['100.64.0.6'], shared: true }), 10)
})

test('withNames: a server listed by its name is the computer that signed in from that address', () => {
  const here: Access = { ended: [{ names: ['m1', IP], at: 7 }], revoked: [['m1', IP]], inside: [['m2', '100.64.0.6']] }, now = withNames(here, [[NAME, IP], ['m2', 'x.t.ts.net']])
  assert.equal(endedAt({ hosts: [NAME] }, here), undefined)
  assert.equal(endedAt({ hosts: [NAME] }, now), 7)
  assert.deepEqual([now.inside, now.revoked], [here.inside, here.revoked]) // the id a computer gives itself is none of Tailscale's names
  const moved = withNames({ ...here, ended: [{ names: ['m1', IP, 'old.t.ts.net'], at: 7 }] }, [[NAME, IP]])
  assert.equal(endedAt({ hosts: [NAME] }, moved), undefined) // Tailscale gave its address to another computer since
  const old: Access = { revoked: [['l', IP]], inside: [] }
  assert.equal(withNames(old, [[NAME, IP]]), old) // there the number of names tells a link from a computer
})

test('oneComputer: any name both have, but no address where both have a name that stays', () => {
  assert.ok(oneComputer([IP], [IP, NAME, 'n1CNTRL']))
  assert.ok(oneComputer(['100.64.0.9', 'n1CNTRL'], [IP, NAME, 'n1CNTRL']))
  assert.ok(!oneComputer([IP, 'n2CNTRL'], [IP, NAME, 'n1CNTRL']))
  assert.ok(!oneComputer([], []))
})

test('isTailnetName: what Tailscale calls a computer is no id a computer may give itself', () => {
  for (const id of ['100.64.0.1', 'fd7a:115c:a1e0::5', 'mac.tail.ts.net', 'mac.tail.ts.net.', 'nAbCNTRL']) assert.ok(isTailnetName(id), id)
  for (const id of ['3f0e6a52-6c0e-4e6e-9f7e-0d6b2f5b7a11', 'm1', 'mac.local', 'box-4000']) assert.ok(!isTailnetName(id), id)
})
