import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { AttachmentRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { markVerified } from '../../download.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { linkModel, MODEL_SHA256, setModel, setTools } from '../transcription/whisper.js'
import { attachments, claim, content, expire } from './attach.js'
import { audioWait, transcriptStatus, type TranscriptStatus } from './audio.js'

const FAKE = fileURLToPath(new URL('../transcription/fakewhisper.sh', import.meta.url)), H = { authorization: 'Bearer tok' }
let go = ''
beforeEach(() => { setTools({ whisper: FAKE, ffmpeg: null, brew: null }) })
afterEach(() => { setTools(undefined); audioWait.ms = 240_000; delete process.env.FAKE_WHISPER_GO; delete process.env.FAKE_WHISPER_LOG })

type X = { ctx: Ctx; claude: FakeClaude; a: string; app: ReturnType<typeof createApp>; up(name: string, says: string): Promise<AttachmentRef>; status(id: string, method?: string): Promise<TranscriptStatus>; until(id: string, state: string): Promise<TranscriptStatus> }
async function withCtx(fn: (x: X) => Promise<void>, model = true): Promise<void> {
  const claude = new FakeClaude([]), { ctx, root, cleanup } = makeCtx(claude)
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
  try { await fn({ ctx, claude, a, app, up, status, until }) } finally { ctx.plugins.get('files')!.halt!(ctx); cleanup() }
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
  const ref = await up('talk.mp3', 'MORE')
  for (let i = 0; i < 100 && transcriptStatus(ctx, attachments(ctx).get(ref.id)!).atMs !== 75_000; i++) await new Promise((r) => setTimeout(r, 25))
  audioWait.ms = 50
  const t = turn(), part = await read(ctx, a, { id: ref.id }, t)
  assert.match(part, /still being transcribed \(01:15 of 01:30 done\).*call attachment_read again/)
  assert.match(part, /lines 1-1 of 1;.*\n\[00:00\] The launch is on Friday\. .*budget/)
  assert.doesNotMatch(part, /everything we agreed/, 'the last line can still grow, so a Bot that goes on from the next one would miss the rest of it')
  assert.equal(t.tainted, true)
  audioWait.ms = 240_000
  const ac = new AbortController(), wait = read(ctx, a, { id: ref.id }, turn(), [], ac.signal)
  ac.abort()
  await assert.rejects(wait, /Stopped/)
  await assert.rejects(read(ctx, a, { id: ref.id }, turn(), [], ac.signal), /Stopped/)
  fs.writeFileSync(go, '')
  await until(ref.id, 'ready')
  assert.match(await read(ctx, a, { id: ref.id, from: 2 }), /lines 2-2 of 2\..*\n\[01:05\] That is everything we agreed.* The door code is 4417\.$/)
}))

test('a Bot that keeps asking for a recording that is still waiting is not stopped as stuck; repeating a finished one still is', { timeout: 60_000 }, () => withCtx(async ({ ctx, claude, a, up, until }) => {
  const one = await up('one.wav', 'SLOW 1'), two = await up('two.wav', 'two')
  await until(one.id, 'running')
  audioWait.ms = 10
  // six times the same call, then the two in turn: neither is going in circles
  const asks = [...Array<AttachmentRef>(6).fill(two), ...Array.from({ length: 8 }, (_, i) => (i % 2 ? two : one))]
  claude.script = [...asks.map((r, i) => [toolUse(`t${i}`, 'attachment_read', { id: r.id })]), [text('Still working on them.')]]
  const said = () => JSON.stringify(claude.calls.at(-1)!.messages)
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'summarise both', attachments: [one.id, two.id] })
  await ctx.loop.idle(a)
  assert.equal(claude.calls.length, asks.length + 1)
  assert.match(said(), /waiting for another recording/)
  assert.doesNotMatch(said(), /Not run: identical|without progress/)
  assert.deepEqual(ctx.tx.page(a).filter((e) => e.body.kind === 'error'), [])
  fs.writeFileSync(go, '')
  await until(two.id, 'ready')
  claude.calls = []
  claude.script = [...[1, 2, 3].map((i) => [toolUse(`r${i}`, 'attachment_read', { id: two.id })]), [text('Done.')]]
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'and now?' })
  await ctx.loop.idle(a)
  assert.match(said(), /Not run: identical/)
}))

test('a queued recording while speech to text is not ready: the read fails at once, so a Bot that repeats it is stopped as stuck and not shown as transcribing', { timeout: 60_000 }, () => withCtx(async ({ ctx, claude, a, up, status, until }) => {
  const one = await up('one.wav', 'SLOW 1'), two = await up('two.wav', 'two')
  await until(one.id, 'running')
  const tool = ctx.plugins.get('files')!.tools.find((x) => x.name === 'attachment_read')!, c = { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' } }
  const waits = (id: string) => [(tool.poll as (i: unknown, c: unknown) => boolean)({ id }, c), tool.watches!({ id }, c as never)]
  assert.deepEqual(waits(two.id), [true, 'Transcribing two.wav'])
  setModel(ctx, 'large-v3') // chosen at once, not downloaded
  assert.equal((await status(two.id)).state, 'waiting')
  assert.deepEqual(waits(two.id), [false, undefined])
  assert.deepEqual(waits(one.id), [true, 'Transcribing one.wav'], 'that one has its model and goes on')
  claude.script = [...[1, 2, 3].map((i) => [toolUse(`t${i}`, 'attachment_read', { id: two.id })]), [text('I cannot read it yet.')]]
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'summarise the second', attachments: [two.id] })
  await ctx.loop.idle(a)
  const said = JSON.stringify(claude.calls.at(-1)!.messages)
  assert.match(said, /No speech model is downloaded/)
  assert.match(said, /Not run: identical/)
}))

test('a message from the owner ends the wait at once, with the part that is done; the work goes on', { timeout: 60_000 }, () => withCtx(async ({ ctx, claude, a, up, status, until }) => {
  const ref = await up('talk.wav', 'SLOW')
  await until(ref.id, 'running')
  claude.script = [[toolUse('t1', 'attachment_read', { id: ref.id })], [text('It is noon.')]]
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'summarise it', attachments: [ref.id] })
  await waitFor(() => ctx.agents.get(a)!.watching === 'Transcribing talk.wav')
  const t0 = Date.now()
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'never mind, what time is it?' })
  await ctx.loop.idle(a)
  assert.ok(Date.now() - t0 < 5000)
  const last = JSON.stringify(claude.calls[1]!.messages.at(-1))
  assert.match(last, /still being transcribed.*the owner sent a message, so the wait ended early.*never mind, what time is it\?/)
  assert.equal((await status(ref.id)).state, 'running')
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

/** What the owner does in Settings > Voice: another model is there, and chosen. */
const choose = (ctx: Ctx, id: string) => {
  const f = path.join(ctx.cfg.dataRoot, `${id}.bin`), b = Buffer.alloc(1_000_001); b.writeUInt32LE(0x67676d6c, 0); fs.writeFileSync(f, b)
  linkModel(ctx, id, f); setModel(ctx, id)
}

test('after a change of speech model: the Bot says the transcript is from the old one, and asking for it again replaces it', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, up, status, until }) => {
  const ref = await up('nota.wav', 'SPANISH')
  const first = await until(ref.id, 'ready')
  assert.deepEqual([first.text, first.model], ['[00:00] The land some and tose on the V earnest.', 'Base (English)'])
  assert.doesNotMatch(await read(ctx, a, { id: ref.id }), /Transcribe again/)
  choose(ctx, 'large-v3')
  assert.equal((await status(ref.id)).text, first.text, 'looking at it does not start hours of work')
  assert.match(await read(ctx, a, { id: ref.id }), /made with the Base \(English\) speech model; the owner has since chosen Large v3 \(multilingual\).*Transcribe again.*earnest/s)
  assert.equal((await status(ref.id, 'POST')).state, 'running', 'no other recording to wait for')
  const again = await until(ref.id, 'ready')
  assert.deepEqual([again.text, again.model], ['[00:00] El lanzamiento es el viernes.', 'Large v3 (multilingual)'])
  const out = await read(ctx, a, { id: ref.id })
  assert.match(out, /viernes/)
  assert.doesNotMatch(out, /earnest|Transcribe again/)
}))

test('attaching the same recording again never starts it over, also not after a change of speech model; the button does', { timeout: 30_000 }, () => withCtx(async ({ ctx, up, status, until }) => {
  const log = process.env.FAKE_WHISPER_LOG = path.join(ctx.cfg.dataRoot, 'calls.log'), runs = () => fs.readFileSync(log, 'utf8').trim().split('\n').length
  const one = await up('nota.wav', 'SPANISH')
  await until(one.id, 'ready')
  assert.equal((await status((await up('copy.wav', 'SPANISH')).id)).state, 'ready')
  choose(ctx, 'large-v3')
  const two = await up('nota.wav', 'SPANISH'), s = await status(two.id)
  assert.deepEqual([s.state, s.model], ['ready', 'Base (English)'])
  assert.equal(runs(), 1)
  await status(two.id, 'POST')
  assert.match((await until(two.id, 'ready')).text!, /viernes/)
  assert.match((await status(one.id)).text!, /viernes/)
  assert.equal(runs(), 2)
}))

test('a finished transcript is announced as readable when the model chosen now is not downloaded', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, up, until }) => {
  const ref = await up('memo.wav', 'hello')
  await until(ref.id, 'ready')
  setModel(ctx, 'large-v3') // chosen at once, still downloading
  const again = await up('memo.wav', 'hello'), msg = await note(ctx, again)
  assert.match(msg, new RegExp(`Read what is said in it with attachment_read \\{id: "${again.id}"\\}`))
  assert.doesNotMatch(msg, /no transcript|Tell the owner/)
  assert.match(await read(ctx, a, { id: again.id }), /Friday/)
  assert.match(await note(ctx, await up('new.wav', 'another')), /there is no transcript\. No speech model .*Tell the owner/)
}))

test('while it is made again the viewer and the Bot keep the old text; stopped, failed or with no model, it is still there', { timeout: 30_000 }, () => withCtx(async ({ ctx, a, app, up, status, until }) => {
  const ref = await up('nota.wav', 'SLOW SPANISH')
  await until(ref.id, 'ready')
  choose(ctx, 'large-v3')
  const other = await up('other.wav', 'SLOW')
  await until(other.id, 'running')
  const queued = await status(ref.id, 'POST')
  assert.deepEqual([queued.state, queued.model, /earnest/.test(queued.text!)], ['waiting', 'Base (English)', true])
  assert.match(await read(ctx, a, { id: ref.id }), /being transcribed again now \(waiting for another recording\).*earnest/s)
  assert.equal((await app.request(`/api/attachments/${other.id}`, { method: 'DELETE', headers: H })).status, 200) // removed, so the second gets its turn
  for (let i = 0; i < 200 && (await status(ref.id)).atMs !== 2000; i++) await new Promise((r) => setTimeout(r, 25)) // the new run has its first words
  const half = await status(ref.id)
  assert.deepEqual([half.state, half.model, half.text, half.totalMs], ['running', 'Base (English)', '[00:00] The land some and tose on the V earnest.', 75_000])
  const tails: string[] = [], part = await read(ctx, a, { id: ref.id }, turn(), tails) // 4 minutes when it waits for the new text
  assert.match(part, /made with the Base \(English\) speech model and being transcribed again now \(00:02 of 01:15 done\).*earnest/s)
  assert.doesNotMatch(part, /lanzamiento|Transcribe again/)
  assert.deepEqual(tails, [])
  const tool = ctx.plugins.get('files')!.tools.find((x) => x.name === 'attachment_read')!, c = { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' } }
  assert.deepEqual([(tool.poll as (i: unknown, c: unknown) => boolean)({ id: ref.id }, c), tool.watches!({ id: ref.id }, c as never)], [false, undefined], 'it does not wait, so asking again and again is a loop')
  assert.equal(await ctx.plugins.get('files')!.halt!(ctx), 1)
  const kept = await status(ref.id)
  assert.deepEqual([kept.state, /earnest/.test(kept.text!)], ['ready', true])

  setTools({ whisper: '/bin/false', ffmpeg: null })
  await status(ref.id, 'POST')
  const failed = await until(ref.id, 'failed')
  assert.match(failed.message!, /Transcribing this file failed/)
  assert.match(failed.text!, /earnest/)
  assert.match(await read(ctx, a, { id: ref.id }), /earnest/)

  setTools({ whisper: null, ffmpeg: null })
  const off = await status(ref.id, 'POST')
  assert.deepEqual([off.state, /earnest/.test(off.text!)], ['unavailable', true])
  assert.match(off.message!, /Settings > Voice/)
  assert.match(await read(ctx, a, { id: ref.id }), /earnest/)
}))
