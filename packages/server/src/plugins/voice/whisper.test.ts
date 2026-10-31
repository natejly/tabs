import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { VoiceError } from './errors.js'
import { markVerified } from '../../download.js'
import { MODEL_SHA256, checkModel, downloadModel, localStatus, modelUrl, parseTdrz, setModel, setTools, whisperTranscriber } from './whisper.js'

beforeEach(() => { delete process.env.OPENAI_API_KEY; setTools({ whisper: '/fake/whisper-cli', brew: null, ffmpeg: '/fake/ffmpeg' }) })
afterEach(() => { delete process.env.OPENAI_API_KEY; setTools(undefined) })

const mk = (model = true) => {
  const m = makeCtx(new FakeClaude([]))
  if (model) { fs.mkdirSync(path.join(m.root, 'whisper'), { recursive: true }); const f = path.join(m.root, 'whisper', 'ggml-base.en.bin'); fs.writeFileSync(f, 'x'); markVerified(f, MODEL_SHA256['base.en']!) } // stand-in bytes, pre-verified
  return m
}
type Call = { file: string; args: string[] }
const fakeExec = (stdout = '  hello\n world \n') => {
  const calls: Call[] = []
  return { calls, execFile: async (file: string, args: string[]) => { calls.push({ file, args }); return { stdout } } }
}
const wav = { bytes: Buffer.from('abc'), mime: 'audio/wav' }

test('wav goes straight to whisper-cli; stdout is joined and trimmed; partial is greedy', async () => {
  const { ctx, cleanup } = mk()
  try {
    const f = fakeExec()
    const t = whisperTranscriber(ctx, f)
    assert.deepEqual(await t.transcribe(wav, { language: 'de' }), { text: 'hello world', engine: 'cli' })
    assert.equal(f.calls.length, 1)
    const a = f.calls[0]!.args
    assert.equal(f.calls[0]!.file, '/fake/whisper-cli')
    assert.deepEqual(a.filter((x) => ['-nt', '-np'].includes(x)), ['-nt', '-np'])
    assert.equal(a[a.indexOf('-l') + 1], 'en') // base.en only speaks English
    assert.ok(a[a.indexOf('-m') + 1]!.endsWith('ggml-base.en.bin'))
    assert.ok(!a.includes('-bo'))
    await t.partial!(wav)
    assert.ok(f.calls[1]!.args.includes('-bo') && f.calls[1]!.args.includes('-bs'))
    assert.equal((ctx.db.prepare("SELECT COUNT(*) AS n FROM usage_calls WHERE source = 'stt'").get() as { n: number }).n, 1) // the partial is not a ledger row
  } finally { cleanup() }
})

test('webm goes through ffmpeg first and every temp file is removed; no ffmpeg is a plain 502', async () => {
  const { ctx, cleanup } = mk()
  try {
    const f = fakeExec()
    await whisperTranscriber(ctx, f).transcribe({ bytes: Buffer.from('abc'), mime: 'audio/webm;codecs=opus' })
    assert.equal(f.calls.length, 2)
    assert.equal(f.calls[0]!.file, '/fake/ffmpeg')
    const args = f.calls[0]!.args, inp = args[2]!, wavOut = args.at(-1)!
    assert.ok(args.includes('16000') && wavOut.endsWith('.wav') && inp.endsWith('.webm'))
    assert.equal(f.calls[1]!.args[f.calls[1]!.args.indexOf('-f') + 1], wavOut)
    assert.ok(!fs.existsSync(inp) && !fs.existsSync(wavOut))
    setTools({ whisper: '/fake/whisper-cli', ffmpeg: null })
    await assert.rejects(whisperTranscriber(ctx, f).transcribe({ bytes: Buffer.from('a'), mime: 'audio/mp4' }), (e: VoiceError) => e.status === 502 && /ffmpeg/.test(e.message))
  } finally { cleanup() }
})

test('not installed or model missing: 503 no_key and nothing runs', async () => {
  const a = mk(), b = mk(false)
  try {
    const f = fakeExec()
    setTools({ whisper: null })
    await assert.rejects(whisperTranscriber(a.ctx, f).transcribe(wav), (e: VoiceError) => e.status === 503 && e.code === 'no_key')
    setTools({ whisper: '/fake/whisper-cli' })
    await assert.rejects(whisperTranscriber(b.ctx, f).transcribe(wav), (e: VoiceError) => e.status === 503 && e.code === 'no_key')
    assert.equal(f.calls.length, 0)
  } finally { a.cleanup(); b.cleanup() }
})

test('provision status hints and localStatus', () => {
  const a = mk(), b = mk(false)
  try {
    setTools({ whisper: null, brew: '/fake/brew' })
    assert.deepEqual(a.ctx.slots.status('transcriber'), { state: 'needs_connection', hint: 'Install whisper.cpp in Settings > General > Voice.', provider: 'local' })
    assert.equal(localStatus(a.ctx).binary, null)
    assert.equal(localStatus(a.ctx).brew, true)
    setTools({ whisper: '/fake/whisper-cli' })
    assert.equal(b.ctx.slots.status('transcriber').state, 'needs_connection')
    assert.equal((b.ctx.slots.status('transcriber') as { hint: string }).hint, 'Download the whisper model in Settings > General > Voice.')
    assert.equal(a.ctx.slots.status('transcriber').state, 'ready')
    const s = localStatus(a.ctx)
    assert.equal(s.model, 'base.en')
    assert.equal(s.ready, true)
    assert.deepEqual(s.models.map((m) => [m.id, m.ready]), [['tiny.en', false], ['base.en', true], ['small.en', false], ['small.en-tdrz', false], ['medium.en', false], ['large-v3-turbo', false]])
  } finally { a.cleanup(); b.cleanup() }
})

test('download: progress while streaming, rename on success; failure leaves no .part and says why', async () => {
  const { ctx, root, cleanup } = mk(false)
  try {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const body = new ReadableStream<Uint8Array>({
      async start(c) { c.enqueue(new Uint8Array([1, 2, 3])); await gate; c.enqueue(new Uint8Array([4, 5])); c.close() },
    })
    let url = ''
    const fetch = (async (u: string) => { url = u; return new Response(body, { headers: { 'content-length': '5' } }) }) as unknown as typeof globalThis.fetch
    const done = downloadModel(ctx, 'custom.en', { fetch }) // no pinned hash: kept unchecked
    const t0 = Date.now()
    while (localStatus(ctx).download?.received !== 3) { if (Date.now() - t0 > 3000) assert.fail('no progress'); await new Promise((r) => setTimeout(r, 10)) }
    assert.deepEqual(localStatus(ctx).download, { model: 'custom.en', received: 3, total: 5 })
    release()
    await done
    const file = path.join(root, 'whisper', 'ggml-custom.en.bin')
    assert.equal(url, 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-custom.en.bin')
    assert.equal(fs.readFileSync(file).length, 5)
    assert.ok(!fs.existsSync(`${file}.part`))
    assert.equal(localStatus(ctx).download, undefined)

    fs.rmSync(path.join(root, 'whisper', 'ggml-base.en.bin'), { force: true })
    await downloadModel(ctx, 'base.en', { fetch: (async () => { url = ''; return new Response('wrong bytes') }) as unknown as typeof globalThis.fetch })
    assert.ok(!fs.existsSync(path.join(root, 'whisper', 'ggml-base.en.bin'))) // pinned model: wrong checksum keeps nothing
    assert.match(localStatus(ctx).error ?? '', /Downloading the model failed/)
    await downloadModel(ctx, 'tiny.en', { fetch: (async () => new Response('no', { status: 500 })) as typeof globalThis.fetch })
    assert.ok(!fs.existsSync(path.join(root, 'whisper', 'ggml-tiny.en.bin.part')))
    assert.match(localStatus(ctx).error ?? '', /Downloading the model failed/)
  } finally { cleanup() }
})

test('routes: GET /api/voice shape; PUT model rejects unknown ids; install without brew is 400', async () => {
  const { ctx, cleanup } = mk()
  try {
    const app = createApp(ctx, 'tok')
    const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const j = (await (await app.request('/api/voice', { headers: h })).json()) as { dictation: unknown; openaiVoices: unknown[]; transcriber: unknown; local: { ready: boolean; model: string } }
    assert.deepEqual(j.dictation, { available: true })
    assert.deepEqual(j.openaiVoices, [])
    assert.deepEqual(j.transcriber, { chosen: 'local', effective: 'local', openaiReady: false })
    assert.equal(j.local.ready, true)
    assert.equal((await app.request('/api/voice/local', { headers: h })).status, 200)
    assert.equal((await app.request('/api/voice/local/model', { method: 'PUT', headers: h, body: JSON.stringify({ model: 'huge' }) })).status, 400)
    const ok = await app.request('/api/voice/local/model', { method: 'PUT', headers: h, body: JSON.stringify({ model: 'base.en' }) }) // already on disk: no download starts
    assert.equal(((await ok.json()) as { model: string }).model, 'base.en')
    assert.equal((await app.request('/api/voice/local/install', { method: 'POST', headers: h })).status, 400)
    assert.equal((await app.request('/api/voice/local')).status, 401)
  } finally { cleanup() }
})

test('owner never chose + OpenAI key: dictation defaults to OpenAI; an explicit local choice does not', async () => {
  const { ctx, cleanup } = mk(false)
  try {
    storeKey(ctx, 'openai', 'sk-test-SECRETKEY1234')
    const app = createApp(ctx, 'tok')
    const h = { authorization: 'Bearer tok' }
    const j = (await (await app.request('/api/voice', { headers: h })).json()) as { dictation: unknown; transcriber: unknown }
    assert.deepEqual(j.dictation, { available: true })
    assert.deepEqual(j.transcriber, { chosen: 'openai', effective: 'openai', openaiReady: true })
    assert.equal(ctx.plugins.get('voice')!.status!(ctx).state, 'ready')
    ctx.settings.put({ capabilities: { transcriber: 'local' } })
    const k = (await (await app.request('/api/voice', { headers: h })).json()) as { dictation: unknown }
    assert.deepEqual(k.dictation, { available: false, reason: 'not_installed' })
    assert.equal(ctx.plugins.get('voice')!.status!(ctx).state, 'needs_connection')
  } finally { cleanup() }
})

test('tdrz model: -tdrz, English, speaker turns become newlines; prompt is passed; calls run one at a time', async () => {
  const { ctx, root, cleanup } = mk()
  try {
    fs.writeFileSync(path.join(root, 'whisper', 'ggml-small.en-tdrz.bin'), 'x'); markVerified(path.join(root, 'whisper', 'ggml-small.en-tdrz.bin'), MODEL_SHA256['small.en-tdrz']!)
    setModel(ctx, 'small.en-tdrz')
    const f = fakeExec('hello [SPEAKER_TURN] world')
    const t = whisperTranscriber(ctx, f)
    assert.deepEqual(await t.transcribe(wav, { language: 'de', prompt: 'Standup. hi' }), { text: 'hello\nworld', engine: 'cli' })
    const a = f.calls[0]!.args
    assert.ok(a.includes('-tdrz'))
    assert.equal(a[a.indexOf('-l') + 1], 'en')
    assert.equal(a[a.indexOf('--prompt') + 1], 'Standup. hi')
    const log: string[] = []
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const slow = whisperTranscriber(ctx, { execFile: async () => { log.push('start'); await gate; log.push('end'); return { stdout: 'x' } } })
    const both = Promise.all([slow.transcribe(wav), slow.transcribe(wav)])
    await new Promise((r) => setTimeout(r, 30))
    assert.deepEqual(log, ['start'])
    open()
    await both
    assert.deepEqual(log, ['start', 'end', 'start', 'end'])
  } finally { cleanup() }
})

test('parseTdrz: turns end at [SPEAKER_TURN]; a trailing line without the marker is its own turn', () => {
  const out = parseTdrz('[00:00:00.000 --> 00:00:02.500]   Hello there.\n[00:00:02.500 --> 00:00:04.000]   How are you? [SPEAKER_TURN]\n[00:01:04.000 --> 00:01:05.250]   Fine, thanks.\n')
  assert.deepEqual(out, [{ t0: 0, t1: 4000, text: 'Hello there. How are you?' }, { t0: 64000, t1: 65250, text: 'Fine, thanks.' }])
})

test('a -tdrz model runs without -nt and returns turns plus the wav; partial stays plain', async () => {
  const { ctx, root, cleanup } = mk(false)
  try {
    fs.mkdirSync(path.join(root, 'whisper'), { recursive: true })
    fs.writeFileSync(path.join(root, 'whisper', 'ggml-small.en-tdrz.bin'), 'x'); markVerified(path.join(root, 'whisper', 'ggml-small.en-tdrz.bin'), MODEL_SHA256['small.en-tdrz']!)
    setModel(ctx, 'small.en-tdrz')
    const f = fakeExec('[00:00:00.000 --> 00:00:01.000]   hi [SPEAKER_TURN]\n[00:00:01.000 --> 00:00:02.000]   yo\n')
    const t = whisperTranscriber(ctx, f)
    const r = await t.transcribe(wav)
    assert.deepEqual(r.turns, [{ t0: 0, t1: 1000, text: 'hi' }, { t0: 1000, t1: 2000, text: 'yo' }])
    assert.equal(r.text, 'hi\nyo')
    assert.equal(r.wav?.toString(), 'abc')
    assert.ok(!f.calls[0]!.args.includes('-nt') && f.calls[0]!.args.includes('-tdrz'))
    await t.partial!(wav)
    assert.ok(f.calls[1]!.args.includes('-nt'))
  } finally { cleanup() }
})

test('no OpenAI key: unchosen transcriber resolves to local whisper once ready; /api/voice says local; a key flips unchosen to openai only when local is not ready', async () => {
  const { transcriberFor } = await import('./index.js')
  const a = mk(false), b = mk(true)
  try {
    assert.throws(() => transcriberFor(a.ctx))
    assert.equal(typeof transcriberFor(b.ctx).transcribe, 'function') // the slot default is local, so no key needed
    const app = createApp(b.ctx, 'tok')
    const j = (await (await app.request('/api/voice', { headers: { authorization: 'Bearer tok' } })).json()) as { transcriber: { effective?: string }; dictation: { available: boolean } }
    assert.equal(j.transcriber.effective, 'local')
    assert.equal(j.dictation.available, true)
    storeKey(a.ctx, 'openai', 'sk-test-1234567890')
    const ja = (await (await createApp(a.ctx, 'tok').request('/api/voice', { headers: { authorization: 'Bearer tok' } })).json()) as { transcriber: { effective?: string } }
    assert.equal(ja.transcriber.effective, 'openai')
  } finally { a.cleanup(); b.cleanup() }
})

test('binary lookup: env override, then the bundled Resources/bin, then PATH', async () => {
  const { findBinary, findServer } = await import('./whisper.js')
  setTools(undefined)
  const res = fs.mkdtempSync(path.join(os.tmpdir(), 'res-')), bin = path.join(res, 'bin')
  fs.mkdirSync(bin)
  for (const n of ['whisper-cli', 'whisper-server']) fs.writeFileSync(path.join(bin, n), '#!/bin/sh\n', { mode: 0o755 })
  const p = process as { resourcesPath?: string }, prev = p.resourcesPath, envPrev = process.env.BOATHOUSE_WHISPER_CLI
  p.resourcesPath = res
  try {
    assert.equal(findBinary(), path.join(bin, 'whisper-cli'))
    assert.equal(findServer(), path.join(bin, 'whisper-server'))
    process.env.BOATHOUSE_WHISPER_CLI = '/bin/sh'
    assert.equal(findBinary(), '/bin/sh')
  } finally { p.resourcesPath = prev; if (envPrev === undefined) delete process.env.BOATHOUSE_WHISPER_CLI; else process.env.BOATHOUSE_WHISPER_CLI = envPrev }
})

test('tdrz is pinned to the tinydiarize repo; a tampered model is refused, audited and set aside before whisper-cli sees it', async () => {
  assert.match(modelUrl('small.en-tdrz'), /akashmjn\/tinydiarize-whisper\.cpp\/resolve\/d44ba793/)
  assert.equal(MODEL_SHA256['small.en-tdrz'], 'ceac3ec06d1d98ef71aec665283564631055fd6129b79d8e1be4f9cc33cc54b4')
  assert.match(modelUrl('base.en'), /ggerganov\/whisper\.cpp\/resolve\/5359861c/)
  const { ctx, root, cleanup } = mk()
  try {
    const f = fakeExec()
    const file = path.join(root, 'whisper', 'ggml-base.en.bin')
    fs.writeFileSync(file, 'tampered') // new size/mtime: the sidecar no longer matches, so it is re-hashed and fails
    await assert.rejects(whisperTranscriber(ctx, f).transcribe(wav), (e: VoiceError) => /integrity check\. Download it again in Settings > Voice/.test(e.message))
    assert.equal(f.calls.length, 0)
    assert.ok(!fs.existsSync(file) && fs.existsSync(`${file}.bad`))
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='model_integrity_failed'").get())
    await assert.rejects(checkModel(ctx, 'tiny.en'), /ENOENT/) // a missing file is not an integrity failure
  } finally { cleanup() }
})
