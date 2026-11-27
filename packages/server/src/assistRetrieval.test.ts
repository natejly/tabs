import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { Meeting, MeetingAssistEvent } from '@boathouse/protocol'
import { createApp } from './http.js'
import { createFile } from './plugins/files/tools.js'
import { setTranscriber } from './plugins/meetings/slots.js'
import { ragPlugin } from './ragtest.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

const hasRg = ['/opt/homebrew/bin/rg', '/usr/local/bin/rg', ...(process.env.PATH ?? '').split(':').map((d) => `${d}/rg`)].some((p) => fs.existsSync(p))

function setup() {
  const claude = new FakeClaude([[text('- one')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [ragPlugin()], { retrieval: 'test' })
  setTranscriber(ctx, { id: 'fake', async transcribe() { return { text: 'x' } } })
  const app = createApp(ctx, 'tok')
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const req = (path: string, body?: unknown) => app.request(`/api/meetings${path}`, { method: 'POST', headers: H, body: JSON.stringify(body ?? {}) })
  const events = async (r: Response) => (await r.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as MeetingAssistEvent)
  const prompt = () => { const x = claude.calls[0]!.messages[0]!.content; return typeof x === 'string' ? x : (x as { type: string; text?: string }[]).find((b) => b.type === 'text')!.text! }
  return { ctx, req, events, prompt, cleanup, start: async () => (await (await req('', { title: 'Sync', system: 'device' })).json()) as Meeting }
}

test('assist grounds in the retrieval slot through the shared getRetrieval', async () => {
  const s = setup()
  const m = await s.start()
  const f = createFile(s.ctx, m.agentId, 'notes/pricing.md', 'x', 'owner')
  s.ctx.slots.get('retrieval').upsert({ id: 'file:f1', owner: m.agentId, kind: 'file', ref: f.id, title: 'notes/pricing.md', text: 'The enterprise pricing tier costs more.', updatedAt: Date.now() })
  await s.ctx.slots.get('retrieval').idle()
  const ev = await s.events(await s.req(`/${m.id}/assist`, { kind: 'question', q: 'enterprise pricing tier' }))
  assert.deepEqual(ev[0], { sources: [{ title: 'pricing.md', fileId: f.id }] })
  assert.match(s.prompt(), /pricing\.md: The enterprise pricing tier costs more\./)
  s.cleanup()
})

test('assist falls back to keyword search when the slot search errors', { skip: !hasRg }, async () => {
  const s = setup()
  const m = await s.start()
  createFile(s.ctx, m.agentId, 'notes/pricing.md', 'The enterprise pricing tier costs more.', 'owner')
  s.ctx.slots.get('retrieval').search = async () => { throw new Error('engine down') }
  const ev = await s.events(await s.req(`/${m.id}/assist`, { kind: 'question', q: 'enterprise pricing tier' }))
  assert.ok(ev[0] && 'sources' in ev[0] && ev[0].sources[0]?.title === 'pricing.md')
  assert.ok(!ev.some((e) => 'error' in e))
  s.cleanup()
})
