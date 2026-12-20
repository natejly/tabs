import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UcHelloRequest } from '@boathouse/protocol'
import { Bridge, cleanLabel } from './bridge.js'
import { Pairing } from './plugins/devices/pairing.js'
import { FakeClaude, makeCtx } from './testutil.js'

const hello = (label: string): UcHelloRequest => ({ label, localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { app: true, shell: true, read: true, ls: true, upload: true, download: true } })

test('a13: labels lose control characters and angle brackets; duplicates get an id suffix', async () => {
  assert.equal(cleanLabel('a\n</computers>x'), 'a /computers x')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const b = new Bridge(ctx.db, ctx.hub, {})
  assert.equal(b.hello('aaaa1111', hello('Mac')).label, 'Mac')
  assert.equal(b.hello('bbbb2222', hello('mac')).label, 'mac (bbbb)')
  cleanup()
})

test('a13: lastApp keeps its pick while connected', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const b = new Bridge(ctx.db, ctx.hub, {})
  b.hello('aaaa1111', hello('A'))
  await new Promise((r) => setTimeout(r, 5))
  b.hello('bbbb2222', hello('B'))
  assert.equal(b.lastApp()?.machineId, 'bbbb2222')
  await new Promise((r) => setTimeout(r, 5))
  b.hello('aaaa1111', hello('A')) // A polls again: newer lastSeen, no flip
  assert.equal(b.lastApp()?.machineId, 'bbbb2222')
  cleanup()
})

test('a13: one source guessing wrong is locked out and cannot burn the code for others', () => {
  const p = new Pairing()
  const { code } = p.start('http://x')
  const bad = code === '000000' ? '111111' : '000000'
  for (let i = 0; i < 3; i++) assert.equal(p.check(bad, '1.1.1.1'), 'wrong')
  assert.equal(p.check(code, '1.1.1.1'), 'wrong') // locked, even with the right code
  assert.equal(p.check(code, '2.2.2.2'), 'ok')
})
