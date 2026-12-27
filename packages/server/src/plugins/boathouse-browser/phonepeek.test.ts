import assert from 'node:assert/strict'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { disk } from '../../uploads/blobs.js'
import { feedFor } from './view.js'

const MB = 1024 * 1024
/** A body with no Content-Length; `chunks` MB of it, or without end. */
const body = (chunks = Infinity) => {
  const seen = { pulled: 0, cancelled: false }
  return { seen, stream: new ReadableStream<Uint8Array>({ pull(c) { if (seen.pulled >= chunks) return c.close(); seen.pulled++; c.enqueue(new Uint8Array(MB)) }, cancel() { seen.cancelled = true } }, { highWaterMark: 0 }) }
}
function rig() {
  const m = makeCtx(new FakeClaude([])), id = m.ctx.agents.ensureMain().id, app = createApp(m.ctx, 'tok')
  const send = (stream: ReadableStream<Uint8Array> | undefined, token = 'tok') => app.request(`/api/boathouse-browser/${id}/chooser?name=film.mov&last=1`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: stream, duplex: 'half' } as RequestInit)
  const temps = () => { const d = join(m.root, 'blobs'); return existsSync(d) ? readdirSync(d).filter((n) => n.endsWith('.tmp')) : [] }
  const got: number[] = []
  /** The page asked for a file and the owner holds the browser. */
  const asking = () => { const f = feedFor(m.ctx, id), extras = { stage: async (_n: string, staged: string) => got.push(statSync(staged).size) }; f.expectsFile = () => extras as never }
  return { ...m, send, temps, got, asking }
}

test('chooser: a file over the 64 MB kept in memory is streamed to disk and handed over; an empty one too', async () => {
  const r = rig()
  try {
    r.asking()
    const b = body(70)
    assert.equal((await r.send(b.stream)).status, 200)
    assert.equal((await r.send(undefined)).status, 200)
    assert.deepEqual([r.got, r.temps()], [[70 * MB, 0], []])
  } finally { r.cleanup() }
})

test('chooser: a body without end stops when the disk is nearly full, and nothing is left', async () => {
  const r = rig(), was = disk.free, b = body()
  try {
    r.asking()
    disk.free = () => (b.seen.pulled < 20 ? 5000 : 400) * MB
    const res = await r.send(b.stream)
    assert.equal(res.status, 507)
    assert.match(((await res.json()) as { error: string }).error, /disk is nearly full/)
    assert.ok(b.seen.pulled < 50 && b.seen.cancelled, `pulled ${b.seen.pulled}`)
    assert.deepEqual([r.got, r.temps()], [[], []])
  } finally { disk.free = was; r.cleanup() }
})

test('chooser: not a byte is read from a caller without a sign-in, or when no page is asking', async () => {
  const r = rig()
  try {
    for (const [token, status] of [['wrong', 401], ['tok', 409]] as const) {
      const b = body()
      assert.equal((await r.send(b.stream, token)).status, status)
      assert.equal(b.seen.pulled, 0, token)
    }
  } finally { r.cleanup() }
})
