import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Meeting, MeetingAssistEvent } from '@boathouse/protocol'
import { createApp } from './http.js'
import { setQcheckEmbedder } from './plugins/meetings/qcheck.js'
import { FakeEmbedder } from './plugins/retrieval/fake.js'
import { setTranscriber } from './plugins/meetings/slots.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

function setup() {
  setQcheckEmbedder(Object.assign(new FakeEmbedder(), { ready: () => false })) // cold: no check, and no llama-server spawned by a test
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('- one')]]))
  setTranscriber(ctx, { id: 'fake', transcribe: async () => ({ text: 'x' }) })
  const app = createApp(ctx, 'tok')
  const req = (p: string, method = 'GET', body?: unknown) => app.request(`/api/meetings${p}`, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const start = async () => (await (await req('', 'POST', { title: 'Sync', system: 'device' })).json()) as Meeting
  const events = async (r: Response) => (await r.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as MeetingAssistEvent)
  return { ctx, app, req, start, events, cleanup }
}

test('fast chunk + assist with segId appends one latency row (ids and ms only); the segment stream pushes the list', async () => {
  const s = setup()
  const m = await s.start()
  const stream = await s.req(`/${m.id}/segments/stream`)
  const rd = stream.body!.getReader(), dec = new TextDecoder()
  assert.match(dec.decode((await rd.read()).value), /^data: \[\]/) // the list on connect
  const end = Date.now() - 1000
  const up = await s.app.request(`/api/meetings/${m.id}/chunks?track=them&seq=0&t0=0&fast=1&end=${end}`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'audio/webm' }, body: 'x' })
  assert.equal(up.status, 200)
  assert.match(dec.decode((await rd.read()).value), /"text":"x"/) // pushed when stored
  await rd.cancel()
  const r = await s.req(`/${m.id}/assist`, 'POST', { kind: 'question', q: 'why?', segId: `${m.id}:them:0` })
  await s.events(r)
  const file = path.join(s.ctx.cfg.dataRoot, 'logs', 'overlay-latency.jsonl')
  await waitFor(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').endsWith('\n'))
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
  assert.equal(rows.length, 1)
  assert.ok((rows[0]!.totalMs as number) >= 1000 && typeof rows[0]!.cutMs === 'number' && typeof rows[0]!.askToFirstTokenMs === 'number')
  assert.ok(!JSON.stringify(rows[0]).includes('why?') && !('text' in rows[0]!))
  s.cleanup()
})
