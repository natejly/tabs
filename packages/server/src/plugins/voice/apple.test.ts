import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { transcriberContract } from '../../slots.contract.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { appleProvision, appleTranscriber, type AppleDeps } from './apple.js'
import { VoiceError } from './errors.js'
import { setTools } from './whisper.js'

const fake = (stdout = '{"text":"hi"}', extra: AppleDeps = {}) => {
  const calls: string[][] = []
  const deps: AppleDeps = { execFile: async (f, a) => { calls.push([f, ...a]); return { stdout } }, exists: () => true, compile: async () => {}, ...extra }
  return { calls, deps }
}
const wav = { bytes: Buffer.from('abc'), mime: 'audio/wav' }

transcriberContract('apple', () => appleTranscriber(makeCtx(new FakeClaude([])).ctx, fake().deps))

test('status: non-darwin, old macOS, no swiftc, ready', () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  const st = (d: AppleDeps) => appleProvision(d).status!(ctx)
  assert.deepEqual(st({ platform: 'linux' }), { state: 'needs_connection', hint: 'Needs a Mac on macOS 26 or later' })
  assert.deepEqual(st({ platform: 'darwin', release: '24.1.0' }), { state: 'needs_connection', hint: 'Needs a Mac on macOS 26 or later' })
  assert.deepEqual(st({ platform: 'darwin', release: '25.6.0', exists: () => false }), { state: 'needs_connection', hint: 'Needs Xcode or the Command Line Tools to build the speech helper' })
  assert.deepEqual(st({ platform: 'darwin', release: '25.6.0', exists: (p) => p.endsWith('boathouse-speech') }), { state: 'ready' })
})

test('webm goes through ffmpeg, wav does not; locale maps from language', async () => {
  setTools({ ffmpeg: '/fake/ffmpeg' })
  try {
    const { ctx } = makeCtx(new FakeClaude([]))
    const f = fake()
    const t = appleTranscriber(ctx, f.deps)
    await t.transcribe(wav, { language: 'de' })
    assert.equal(f.calls.length, 1)
    assert.equal(f.calls[0]![2], 'de_DE')
    await t.transcribe({ bytes: Buffer.from('abc'), mime: 'audio/webm' })
    assert.equal(f.calls.length, 3)
    assert.equal(f.calls[1]![0], '/fake/ffmpeg')
    assert.ok(f.calls[2]![1]!.endsWith('.wav'))
  } finally { setTools(undefined) }
})

test('helper {"error"} becomes a VoiceError with that sentence, even on exit 1', async () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  const t = appleTranscriber(ctx, fake('', { execFile: async () => { throw Object.assign(new Error('x'), { stdout: '{"error":"Could not read that audio file."}\n' }) } }).deps)
  await assert.rejects(t.transcribe(wav), (e) => e instanceof VoiceError && e.message === 'Could not read that audio file.')
})

test('two concurrent calls compile once', async () => {
  const { ctx } = makeCtx(new FakeClaude([]))
  let built = false, compiles = 0
  const f = fake('{"text":"ok"}', { exists: (p) => (p.endsWith('boathouse-speech') ? built : true), compile: async (_s, dest) => { compiles++; await new Promise((r) => setTimeout(r, 20)); fs.writeFileSync(dest, 'x'); built = true } })
  const t = appleTranscriber(ctx, f.deps)
  await Promise.all([t.transcribe(wav), t.transcribe(wav)])
  assert.equal(compiles, 1)
})
