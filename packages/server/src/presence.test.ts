import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RequestFrame, UcHelloRequest } from '@boathouse/protocol'
import { Bridge, OFFLINE_MESSAGE } from './bridge.js'
import { FakeClaude, makeCtx } from './testutil.js'

const hello: UcHelloRequest = {
  label: 'Mac', localRoot: '/', supervised: false, localToolPermission: 'always',
  capabilities: { shell: true, read: true, ls: true, upload: true, download: true },
}
const readFrame = (id: string): RequestFrame => ({ type: 'read', requestId: id, path: '/x', authorizedBy: 'approval' })

test('H8: fast-fail offline, pickup expiry (30 s in prod, short here), timeout, online flag', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const audits: string[] = []
  const b = new Bridge(ctx.db, ctx.hub, { pickupMs: 60, audit: (k) => audits.push(k) })
  try {
    // never seen a machine: original message; seen but stale: offline message, immediately
    await assert.rejects(b.request(readFrame('a'), { timeoutMs: 1000 }), /No computer is connected/)
    b.hello('m1', hello)
    assert.equal(b.listMachines()[0].online, true)
    b.machines.put({ ...b.machines.get('m1')!, lastSeen: Date.now() - 60_000 })
    assert.equal(b.listMachines()[0].online, false)
    const t0 = Date.now()
    await assert.rejects(b.request(readFrame('b'), { timeoutMs: 1000 }), { message: OFFLINE_MESSAGE })
    assert.ok(Date.now() - t0 < 50)

    // online but nobody polls: the request expires after pickupMs and leaves the queue
    b.touch('m1')
    await assert.rejects(b.request(readFrame('c'), { timeoutMs: 5000 }), { message: OFFLINE_MESSAGE })
    assert.equal(b.pending('m1'), 0)
    assert.ok(audits.includes('bridge_expired') && audits.includes('bridge_request'))

    // picked up in time: no pickup expiry; finishing works
    const p = b.request(readFrame('d'), { timeoutMs: 5000 })
    assert.equal(b.poll('m1', [], 5).length, 1)
    await new Promise((r) => setTimeout(r, 120))
    b.submit('m1', [{ type: 'file', requestId: 'd', path: '/x', contentBase64: '' }])
    assert.equal((await p).type, 'file')

    // picked up but never finished: fails at its timeout with the same message
    const q = b.request(readFrame('e'), { timeoutMs: 80 })
    b.poll('m1', [], 5)
    await assert.rejects(q, { message: OFFLINE_MESSAGE })
  } finally {
    cleanup()
  }
})
