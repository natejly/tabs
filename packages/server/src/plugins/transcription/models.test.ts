import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { markVerified } from '../../download.js'
import { IDLE_UNLOAD_MS, MODEL_SHA256, discoverExisting, isGgmlFile, isLoaded, linkModel, localStatus, removeModel, resetGpuFallback, setModel, setTools, unloadNow, whisperTranscriber } from './whisper.js'

beforeEach(() => { delete process.env.OPENAI_API_KEY; resetGpuFallback(); setTools({ whisper: '/fake/whisper-cli', brew: null, ffmpeg: null }) })
afterEach(() => { setTools(undefined); unloadNow() })

/** A file with the ggml magic and enough bytes to pass for a model. */
const fakeModel = (file: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const b = Buffer.alloc(1_000_100); b.writeUInt32LE(0x67676d6c, 0); fs.writeFileSync(file, b) }
const wav = { bytes: Buffer.from('abc'), mime: 'audio/wav' }

test('use existing: only a real ggml file links; the link wins over the download path and stays on disk when removed', () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const good = path.join(root, 'elsewhere', 'ggml-small.bin'), junk = path.join(root, 'elsewhere', 'notes.bin')
    fakeModel(good); fs.writeFileSync(junk, Buffer.alloc(2_000_000))
    assert.equal(isGgmlFile(good), true)
    assert.equal(isGgmlFile(junk), false)
    assert.equal(isGgmlFile('relative.bin'), false)
    assert.throws(() => linkModel(ctx, 'small', junk), /not a whisper\.cpp model/)
    assert.throws(() => linkModel(ctx, 'nope', good), /Unknown model/)
    linkModel(ctx, 'small', good)
    const m = localStatus(ctx).models.find((x) => x.id === 'small')!
    assert.deepEqual([m.ready, m.linked, m.lang], [true, true, 'multi'])
    removeModel(ctx, 'small')
    assert.equal(localStatus(ctx).models.find((x) => x.id === 'small')!.ready, false)
    assert.ok(fs.existsSync(good), 'the owner file is never deleted')
    setModel(ctx, 'base.en'); fakeModel(path.join(root, 'whisper', 'ggml-base.en.bin'))
    assert.throws(() => removeModel(ctx, 'base.en'), /model in use/)
  } finally { cleanup() }
})

test('discoverExisting finds Handy and Hugging Face cache files and skips ones already set up', () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    fakeModel(path.join(root, 'home/Library/Application Support/com.pais.handy/models/ggml-tiny.bin'))
    fakeModel(path.join(root, 'home/.cache/huggingface/hub/models--ggerganov--whisper.cpp/snapshots/abc/ggml-medium.bin'))
    fakeModel(path.join(root, 'home/.cache/huggingface/hub/models--ggerganov--whisper.cpp/snapshots/abc/ggml-unknown.bin'))
    assert.deepEqual(discoverExisting(ctx, path.join(root, 'home')).map((f) => [f.id, f.source]).sort(), [['medium', 'Hugging Face cache'], ['tiny', 'Handy']])
    fakeModel(path.join(root, 'whisper', 'ggml-tiny.bin'))
    assert.deepEqual(discoverExisting(ctx, path.join(root, 'home')).map((f) => f.id), ['medium'])
  } finally { cleanup() }
})

test('device: CPU adds -ng; Auto retries once on the CPU after a GPU error and then stays there; GPU never falls back', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const base = path.join(root, 'whisper', 'ggml-base.en.bin'); fakeModel(base); markVerified(base, MODEL_SHA256['base.en']!); ctx.settings.put({ voiceDevice: 'cpu' }, 'owner')
    const calls: string[][] = []
    let failFirst = false
    const execFile = async (_f: string, a: string[]) => { calls.push(a); if (failFirst && !a.includes('-ng')) { failFirst = false; throw new Error('metal') } return { stdout: ' hi ' } }
    const t = whisperTranscriber(ctx, { execFile })
    await t.transcribe(wav)
    assert.ok(calls[0]!.includes('-ng'))
    ctx.settings.put({ voiceDevice: 'auto' }, 'owner'); failFirst = true; calls.length = 0
    await t.transcribe(wav)
    assert.deepEqual(calls.map((a) => a.includes('-ng')), [false, true])
    calls.length = 0; await t.transcribe(wav)
    assert.deepEqual(calls.map((a) => a.includes('-ng')), [true])
  } finally { cleanup() }
})

test('idle unload: the choices map to a timer, Unload now clears the warm model', () => {
  assert.deepEqual(Object.keys(IDLE_UNLOAD_MS), ['never', 'now', '2m', '5m', '10m', '15m', '1h'])
  assert.equal(IDLE_UNLOAD_MS.now < 0 && IDLE_UNLOAD_MS.never === 0, true)
  assert.equal(isLoaded(), false)
  unloadNow(); assert.equal(isLoaded(), false)
})
