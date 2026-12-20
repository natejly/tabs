import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttachmentRef } from '@boathouse/protocol'
import { backoffMs, BACKOFF_CAP, createOutbox, createReplayer, MAX_AUTO_AGE, MAX_AUTO_ATTEMPTS, OUTBOX_KEY, type KV, type OutboxEntry } from '../renderer/src/lib/outbox'
import { ApiError } from '../renderer/src/api'
import { alreadyHandled, resolveResilient } from '../renderer/src/components/entries/ApprovalCardView'
import { hydratePending, pendingOf, reconcilePending } from '../renderer/src/lib/pendingSends'

const fake = (limit = Infinity): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>()
  return { m, getItem: (k) => m.get(k) ?? null, removeItem: (k) => void m.delete(k), setItem: (k, v) => { if (v.length > limit) throw new Error('QuotaExceededError'); m.set(k, v) } }
}
const entry = (id: string, p: Partial<OutboxEntry> = {}): OutboxEntry => ({ id, agentId: 'a1', text: 'hello', queue: false, attachments: [], at: 1, attempts: 0, scope: '', ...p })
const ref = (id: string): AttachmentRef => ({ id, name: 'p.txt', kind: 'text', size: 3 })

test('persisted at add and survives a reload', () => {
  const s = fake()
  createOutbox(s).put(entry('m1', { text: 'do not lose me', attachments: [ref('f1')] }))
  const again = createOutbox(s) // fresh module state, same storage
  assert.equal(again.get('m1')?.text, 'do not lose me')
  assert.deepEqual(again.get('m1')?.attachments.map((a) => a.id), ['f1'])
})

test('removed from storage on discard', () => {
  const s = fake(); const b = createOutbox(s)
  b.put(entry('m1')); b.remove('m1')
  assert.equal(createOutbox(s).list().length, 0)
})

test('reload restores Not sent bubbles; reconcile with the server echo removes the durable copy', () => {
  const s = fake()
  createOutbox(s).put(entry('m1'))
  hydratePending(s)
  const p = pendingOf('m1')
  assert.ok(p?.restored && p.failed && p.text === 'hello') // visible as a Not sent bubble
  reconcilePending([{ entryId: 'm1' } as never])
  assert.equal(createOutbox(s).get('m1'), undefined)
})

test('corrupt and quota-exceeding storage is tolerated', () => {
  const bad = fake(); bad.m.set(OUTBOX_KEY, '{not json')
  const b = createOutbox(bad)
  assert.equal(b.list().length, 0)
  assert.equal(bad.m.get(`${OUTBOX_KEY}.corrupt`), '{not json')
  const tiny = fake(2000)
  const o = createOutbox(tiny)
  o.put(entry('m1', { images: [{ mediaType: 'image/png', data: 'x'.repeat(5000) } as never] }))
  assert.equal(o.get('m1')!.images!.length, 1) // memory keeps the picture
  const back = createOutbox(tiny).get('m1')! // the text survived the quota
  assert.equal(back.text, 'hello'); assert.equal(back.imagesDropped, true)
  assert.doesNotThrow(() => createOutbox({ getItem() { throw new Error('x') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') } }).put(entry('z')))
})

const deps = (b: ReturnType<typeof createOutbox>, o: { fail?: () => unknown; t?: { v: number } } = {}) => {
  const sent: { id: string; ids: string[] }[] = []; let uploads = 0; const timers: { fn: () => void; ms: number }[] = []
  const t = o.t ?? { v: 100_000 }
  const r = createReplayer({
    box: b, now: () => t.v,
    uploadPage: async () => { uploads++; return ref('page1') },
    send: async (e, ids) => { sent.push({ id: e.id, ids }); const f = o.fail?.(); if (f) throw f; return { mode: 'started' } },
    schedule: (fn, ms) => { const x = { fn, ms }; timers.push(x); return () => { timers.splice(timers.indexOf(x), 1) } },
  })
  return { r, sent, timers, uploads: () => uploads, t }
}

test('replay after reload reuses the same messageId and never twice once sent', async () => {
  const s = fake(); createOutbox(s).put(entry('m1', { attachments: [ref('f1')] }))
  const d = deps(createOutbox(s))
  await d.r.kick(true)
  await d.r.kick(true)
  assert.deepEqual(d.sent, [{ id: 'm1', ids: ['f1'] }])
})

test('backoff is bounded, replay stops after the attempt cap and on definitive 4xx', async () => {
  assert.equal(backoffMs(1), 2000); assert.equal(backoffMs(20), BACKOFF_CAP)
  const b = createOutbox(fake()); b.put(entry('m1', { at: 1e12 })) // far-future `at`: this test is about the attempt cap, not age
  const d = deps(b, { fail: () => new TypeError('net') })
  for (let i = 0; i < MAX_AUTO_ATTEMPTS + 5; i++) { d.t.v += 10 * 60_000; await d.r.kick() }
  assert.equal(d.sent.length, MAX_AUTO_ATTEMPTS)
  assert.equal(b.get('m1')!.failed !== undefined, true)
  const b2 = createOutbox(fake()); b2.put(entry('m2'))
  const d2 = deps(b2, { fail: () => new ApiError(400, 'bad') })
  await d2.r.kick(true); d2.t.v += 60_000; await d2.r.kick(true); await d2.r.kick()
  assert.equal(d2.sent.length, 1) // definitive: left as Not sent for a manual Retry
  assert.equal((await d2.r.attempt('m2', true)).status, 'failed') // manual Retry still tries
  assert.equal(d2.sent.length, 2)
})

test('a message older than MAX_AUTO_AGE is not replayed automatically, but Retry still sends it', async () => {
  const b = createOutbox(fake()); b.put(entry('old', { at: 100_000 - MAX_AUTO_AGE - 1 })); b.put(entry('fresh', { at: 100_000 - 1000 }))
  const d = deps(b)
  await d.r.kick(true)
  assert.deepEqual(d.sent.map((x) => x.id), ['fresh'])
  assert.equal((await d.r.attempt('old', true)).status, 'sent')
})

test('not hot-looping: a failure waits out its backoff before auto replay', async () => {
  const b = createOutbox(fake()); b.put(entry('m1'))
  const d = deps(b, { fail: () => new TypeError('net') })
  await d.r.kick(); await d.r.kick(); await d.r.kick(true) // same instant
  assert.equal(d.sent.length, 1)
  assert.ok(d.timers.length === 1 && d.timers[0].ms >= 250)
})

test('the page upload is cached on the entry and not repeated on retry', async () => {
  const b = createOutbox(fake()); b.put(entry('m1', { page: { title: 't', url: 'https://x.test' } as never }))
  let fail = true
  const d = deps(b, { fail: () => (fail ? new TypeError('net') : undefined) })
  await d.r.attempt('m1', true); fail = false
  await d.r.attempt('m1', true)
  assert.equal(d.uploads(), 1)
  assert.equal(b.get('m1')!.pageRef?.id, 'page1')
  assert.deepEqual(d.sent[1].ids, ['page1'])
})

test('approval resolve: 404 is already handled, network errors retry, other API errors surface', async () => {
  assert.equal(alreadyHandled(new ApiError(404, 'No pending approval with that id')), true)
  assert.equal(await resolveResilient(async () => { throw new ApiError(404, 'x') }), true)
  let n = 0
  assert.equal(await resolveResilient(async () => { if (++n < 3) throw new TypeError('net') }, { wait: async () => {} }), false)
  assert.equal(n, 3)
  await assert.rejects(resolveResilient(async () => { throw new ApiError(409, 'x') }), /x/)
  await assert.rejects(resolveResilient(async () => { throw new TypeError('net') }, { wait: async () => {} }))
})
