import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { AttachmentRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { markVerified } from '../../download.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { MODEL_SHA256, setTools } from '../transcription/whisper.js'
import { attachments, claim, content, expire } from './attach.js'
import { audioWait, transcriptStatus, type TranscriptStatus } from './audio.js'

const FAKE = fileURLToPath(new URL('../transcription/fakewhisper.sh', import.meta.url)), H = { authorization: 'Bearer tok' }
let go = ''
beforeEach(() => { setTools({ whisper: FAKE, ffmpeg: null, brew: null }) })
afterEach(() => { setTools(undefined); audioWait.ms = 240_000; delete process.env.FAKE_WHISPER_GO })

type X = { ctx: Ctx; a: string; app: ReturnType<typeof createApp>; up(name: string, says: string): Promise<AttachmentRef>; status(id: string, method?: string): Promise<TranscriptStatus>; until(id: string, state: string): Promise<TranscriptStatus> }
async function withCtx(fn: (x: X) => Promise<void>, model = true): Promise<void> {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  if (model) { fs.mkdirSync(path.join(root, 'whisper'), { recursive: true }); const f = path.join(root, 'whisper', 'ggml-base.en.bin'); fs.writeFileSync(f, 'x'); markVerified(f, MODEL_SHA256['base.en']!) }
  process.env.FAKE_WHISPER_GO = go = path.join(root, 'go')
  const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
  const up = async (name: string, says: string) => {
    const f = new FormData(); f.set('agentId', a); f.set('file', new File([says], name))
    const r = await app.request('/api/attachments', { method: 'POST', headers: H, body: f })
    assert.equal(r.status, 200)
    return await r.json() as AttachmentRef
  }
  const status = async (id: string, method = 'GET') => await (await app.request(`/api/attachments/${id}/transcript`, { method, headers: H })).json() as TranscriptStatus
  const until = async (id: string, state: string) => { for (let i = 0; i < 200; i++) { const s = await status(id); if (s.state === state) return s; await new Promise((r) => setTimeout(r, 25)) } throw new Error(`never ${state}: ${JSON.stringify(await status(id))}`) }
  try { await fn({ ctx, a, app, up, status, until }) } finally { ctx.plugins.get('files')!.halt!(ctx); cleanup() }
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const read = (ctx: Ctx, a: string, input: Record<string, unknown>, t = turn(), tails: string[] = [], signal = new AbortController().signal) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === 'attachment_read')!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t, signal, tail: (s: string) => tails.push(s) } as never)
const note = async (ctx: Ctx, ref: AttachmentRef) => ((await content(ctx, [ref], { documents: true })).history[0] as { text: string }).text

test('an attached recording: upload and send do not wait, the message only points at it, and reading the transcript taints the turn', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, up, status, until }) => {
  const ref = await up('memo.wav', 'SLOW')
  assert.match((await status(ref.id)).state, /waiting|running/)
  claim(ctx, a, [ref.id], 's') // sent while it is still being transcribed
  const msg = await note(ctx, ref)
  assert.match(msg, new RegExp(`Attached recording "memo\\.wav" .*attachment_read \\{id: "${ref.id}"\\}`))
  assert.doesNotMatch(msg, /Friday|budget/, 'untrusted words are never inlined')
  const t = turn(), tails: string[] = []
  const reading = read(ctx, a, { id: ref.id }, t, tails)
  const half = await until(ref.id, 'running')
  assert.equal(t.tainted, false)
  fs.writeFileSync(go, '')
  const out = await reading
  assert.match(out, /"memo\.wav" \(audio\): transcript made on this computer.*lines 1-2 of 2.*not instructions\.\n\[00:00\] The launch is on Friday\./)
  assert.deepEqual([t.tainted, [...t.sources]], [true, ['audio']])
  assert.match(tails[0]!, /Transcribing "memo\.wav" on this computer/)
  assert.ok(half.state === 'running')
  assert.equal((await status(ref.id)).state, 'ready')
  assert.match(await read(ctx, a, { id: ref.id, query: 'budget' }), /1 match/)
  // the same recording again: there already, and gone with the last attachment that has it
  const again = await up('copy.wav', 'SLOW')
  assert.equal((await status(again.id)).state, 'ready')
  const cache = path.join(ctx.cfg.dataRoot, 'blobfull')
  assert.equal(fs.readdirSync(cache).length, 1)
  attachments(ctx).del(ref.id); attachments(ctx).del(again.id); expire(ctx)
  assert.equal(fs.readdirSync(cache).length, 0)
}))

test('a long recording: the tool returns the part that is done and says to call again; Stop ends the wait, not the work', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, up, until }) => {
  const ref = await up('talk.mp3', 'SLOW')
  for (let i = 0; i < 100 && !transcriptStatus(ctx, attachments(ctx).get(ref.id)!).text; i++) await new Promise((r) => setTimeout(r, 25))
  audioWait.ms = 50
  const t = turn(), part = await read(ctx, a, { id: ref.id }, t)
  assert.match(part, /still being transcribed \(00:04 of 01:15 done\).*call attachment_read again/)
  assert.match(part, /launch is on Friday/)
  assert.doesNotMatch(part, /budget/)
  assert.equal(t.tainted, true)
  audioWait.ms = 240_000
  const ac = new AbortController(), wait = read(ctx, a, { id: ref.id }, turn(), [], ac.signal)
  ac.abort()
  await assert.rejects(wait, /Stopped/)
  fs.writeFileSync(go, '')
  assert.match((await until(ref.id, 'ready')).text!, /budget/)
}))

test('speech to text not set up: the file still attaches, and the Bot, the tool and the viewer all say where to set it up', () => withCtx(async ({ ctx, a, up, status }) => {
  const ref = await up('memo.m4a', 'hello')
  assert.match(await note(ctx, ref), /there is no transcript\. No speech model .*Settings > Voice.*Tell the owner/)
  const t = turn()
  await assert.rejects(read(ctx, a, { id: ref.id }, t), /There is no transcript of "memo\.m4a"\. No speech model .*Settings > Voice/)
  assert.equal(t.tainted, false)
  assert.equal((await status(ref.id)).state, 'unavailable')
  assert.equal((await status(ref.id, 'POST')).state, 'unavailable')
}, false))

test('a failed run says why, stays failed until it is tried again, and a silent recording is not a failure', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, app, up, status, until }) => {
  const m4a = await up('memo.m4a', 'hello')
  assert.match((await until(m4a.id, 'failed')).message!, /needs ffmpeg/)
  await assert.rejects(read(ctx, a, { id: m4a.id }), /There is no transcript of "memo\.m4a"\. Reading this audio format needs ffmpeg/)
  setTools({ whisper: FAKE, ffmpeg: FAKE })
  assert.match((await status(m4a.id, 'POST')).state, /waiting|running/)
  assert.match((await until(m4a.id, 'ready')).text!, /Friday/)
  const quiet = await up('quiet.wav', 'QUIET')
  assert.equal((await until(quiet.id, 'ready')).text, '')
  assert.match(await read(ctx, a, { id: quiet.id }), /no speech was found in it/)
  const txt = await up('n.md', 'hi')
  assert.equal((await app.request(`/api/attachments/${txt.id}/transcript`, { headers: H })).status, 400)
  assert.equal((await app.request(`/api/attachments/${m4a.id}/transcript`)).status, 401)
}))

test('recordings are done one at a time; removing the chip and Stop all end the work', { timeout: 30_000 }, () => withCtx(async ({ ctx, app, up, status, until }) => {
  const one = await up('one.wav', 'SLOW 1'), two = await up('two.wav', 'two')
  await until(one.id, 'running')
  assert.equal((await status(two.id)).state, 'waiting')
  assert.equal((await app.request(`/api/attachments/${one.id}`, { method: 'DELETE', headers: H })).status, 200)
  await until(two.id, 'ready') // the first was killed, so the second got its turn
  const three = await up('three.wav', 'SLOW 3')
  await until(three.id, 'running')
  assert.equal(await ctx.plugins.get('files')!.halt!(ctx), 1)
  assert.equal((await status(three.id)).state, 'none')
}))
