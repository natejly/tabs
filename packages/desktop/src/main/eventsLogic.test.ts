import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { Entry, PendingApproval } from '@boathouse/protocol'
import { ApprovalTracker, SinceCursor, UNAUTH_BACKOFF_MS, isFreshEntry, jittered, reconnectDelayMs, runEventsLoop, watchOnline } from './eventsLogic'

const serve = (h: (q: IncomingMessage, r: ServerResponse) => void): Promise<{ url: string; srv: Server }> =>
  new Promise((ok) => { const srv = createServer(h); srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, srv })) })
const until = async (f: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)) } }
const never = () => new Promise<void>(() => {})

test('reconnect resumes with since = the highest updatedSeq seen', async () => {
  const seen: (string | null)[] = []
  const { url, srv } = await serve((q, r) => { seen.push(new URL(q.url!, 'http://x').searchParams.get('since')); r.writeHead(200, { 'content-type': 'text/event-stream' }); r.end('event: entry\ndata: {"updatedSeq":7}\n\n') })
  const cur = new SinceCursor()
  let quit = false
  const { done } = runEventsLoop({
    url: () => url, token: () => 't', stallMs: 60_000, quitting: () => quit, getSince: () => cur.value, onUnauthorized: () => {}, onDown: () => {},
    sleep: async () => {}, rand: () => 0.5,
    async onStream(res) { for await (const _ of res.body as unknown as AsyncIterable<Uint8Array>) cur.advance({ updatedSeq: 7 }); if (seen.length >= 2) quit = true },
  })
  try { await done } finally { srv.close() }
  assert.equal(seen[0], null)
  assert.equal(seen[1], '7')
})

test('401 stops the fast retry loop, flags unauthorized, and a wake retries at once', async () => {
  let hits = 0
  const { url, srv } = await serve((_q, r) => { hits++; r.statusCode = 401; r.end() })
  const waits: number[] = []
  const flags: boolean[] = []
  let quit = false
  const { wake, done } = runEventsLoop({
    url: () => url, token: () => 'dead', stallMs: 60_000, quitting: () => quit, getSince: () => 0, onUnauthorized: (on) => flags.push(on), onDown: () => {},
    sleep: (ms) => (waits.push(ms), never()), rand: () => 0.5, onStream: async () => { throw new Error('no stream on 401') },
  })
  try {
    await until(() => waits.length === 1)
    assert.equal(hits, 1) // pre-fix: retried every 1-15 s forever
    assert.equal(waits[0], UNAUTH_BACKOFF_MS)
    assert.deepEqual(flags, [true])
    wake()
    await until(() => hits === 2)
    quit = true
    wake()
    await done
  } finally { srv.close() }
})

test('wake aborts a half-dead "open" stream and reconnects without waiting for the watchdog', async () => {
  let hits = 0
  const open: ServerResponse[] = []
  const { url, srv } = await serve((_q, r) => { hits++; open.push(r); r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write(': hi\n\n') })
  let quit = false
  const { wake, done } = runEventsLoop({
    url: () => url, token: () => 't', stallMs: 600_000, quitting: () => quit, getSince: () => 0, onUnauthorized: () => {}, onDown: () => {},
    sleep: never, async onStream(res) { for await (const _ of res.body as unknown as AsyncIterable<Uint8Array>) { /* hold */ } },
  })
  try {
    await until(() => hits === 1)
    wake()
    await until(() => hits === 2)
    quit = true
    wake()
    await done
  } finally { open.forEach((r) => r.destroy()); srv.closeAllConnections(); srv.close() }
})

test('backoff is jittered +/-20% and 401 waits the long backoff', () => {
  assert.equal(jittered(1000, () => 0), 800)
  assert.equal(jittered(1000, () => 1), 1200)
  assert.notEqual(reconnectDelayMs(2, false, () => 0), reconnectDelayMs(2, false, () => 1))
  assert.equal(reconnectDelayMs(0, true, () => 0.5), UNAUTH_BACKOFF_MS)
  assert.ok(reconnectDelayMs(9, false, () => 1) <= 18_000)
})

const pa = (id: string, createdAt = 0): PendingApproval => ({ approvalId: id, agentId: 'a', botId: 'b', toolName: 't', title: id, summary: '', createdAt, href: '', inline: false, actionHash: 'h' } as unknown as PendingApproval)
test('approvals created during a gap notify once; the first seed of a run is silent', () => {
  const t = new ApprovalTracker()
  assert.deepEqual(t.seed([pa('old', 1)], 1000), []) // pending before the app opened
  assert.deepEqual(t.seed([pa('old', 1), pa('gap', 5000)]).map((p) => p.approvalId), ['gap'])
  assert.equal(t.claim('gap'), false) // the replayed entry for it must not notify again
  assert.equal(t.claim('live'), true)
})

test('first seed leaves approvals newer than the connection to the live stream', () => {
  const t = new ApprovalTracker()
  assert.deepEqual(t.seed([pa('racing', 9000)], 1000), [])
  assert.equal(t.claim('racing'), true)
})

test('after a resume, a pending approval older than 30 s is still fresh; other old entries are not', () => {
  const e = (body: unknown) => ({ createdAt: 0, body }) as unknown as Entry
  const approval = e({ kind: 'approval', status: 'pending', approvalId: 'x' })
  assert.equal(isFreshEntry(approval, 100_000, false), false)
  assert.equal(isFreshEntry(approval, 100_000, true), true)
  assert.equal(isFreshEntry(e({ kind: 'assistant_text' }), 100_000, true), false)
})

test('watchOnline fires on offline -> online only', () => {
  let online = false
  let tick: () => void = () => {}
  let woke = 0
  const stop = watchOnline(() => online, () => woke++, 1, { set: ((f: () => void) => (tick = f, 1)) as never, clear: (() => { tick = () => {} }) as never })
  tick(); assert.equal(woke, 0)
  online = true; tick(); assert.equal(woke, 1)
  tick(); assert.equal(woke, 1)
  online = false; tick(); online = true; tick(); assert.equal(woke, 2)
  stop()
})
