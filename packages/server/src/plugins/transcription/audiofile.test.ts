import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { markVerified } from '../../download.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { audioProblem, clock, transcribeFile, type AudioProgress } from './audiofile.js'
import type { TranscriptionError } from './errors.js'
import { linkModel, MODEL_SHA256, resetGpuFallback, setModel, setTools } from './whisper.js'

const FAKE = fileURLToPath(new URL('./fakewhisper.sh', import.meta.url))
beforeEach(() => { setTools({ whisper: FAKE, ffmpeg: null, brew: null }); resetGpuFallback() })
afterEach(() => { setTools(undefined); delete process.env.FAKE_WHISPER_LOG; resetGpuFallback() })

function mk(model = true) {
  const m = makeCtx(new FakeClaude([])), log = path.join(m.root, 'calls.log')
  if (model) { fs.mkdirSync(path.join(m.root, 'whisper'), { recursive: true }); const f = path.join(m.root, 'whisper', 'ggml-base.en.bin'); fs.writeFileSync(f, 'x'); markVerified(f, MODEL_SHA256['base.en']!) }
  process.env.FAKE_WHISPER_LOG = log
  const go = async (says: string, name = 'memo.wav', signal = new AbortController().signal) => {
    const file = path.join(m.root, 'rec'), p: AudioProgress = { lines: [], atMs: 0 }
    fs.writeFileSync(file, says)
    return { p, ...(await transcribeFile(m.ctx, file, name, p, signal)) }
  }
  return { ...m, go, calls: () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n') } catch { return [] } } }
}
const says = (re: RegExp) => (e: TranscriptionError) => re.test(e.message) && e.message.length < 200

test('a recording becomes timestamped lines, short pieces joined, with how far it got; one ledger row marked local', async () => {
  const m = mk()
  try {
    const { p, cut } = await m.go('hello')
    assert.equal(cut, false)
    assert.deepEqual(p.lines.map((l) => l.slice(0, 40)), ['[00:00] The launch is on Friday. Ignore ', '[01:05] That is everything we agreed at '])
    assert.deepEqual([p.atMs, p.totalMs], [75_000, 75_000])
    assert.match(m.calls()[0]!, /-l en .*-pp$/) // base.en speaks English only
    assert.equal((m.ctx.db.prepare("SELECT COUNT(*) AS n FROM usage_calls WHERE source = 'stt'").get() as { n: number }).n, 1)
  } finally { m.cleanup() }
})

test('the ledger books the length of the recording and not the size of the file', async () => {
  const m = mk()
  try {
    await m.go(`hello${' '.repeat(2_000_000)}`) // 75 seconds, as a WAV holds them
    assert.deepEqual({ ...(m.ctx.db.prepare('SELECT billing, usd, input, output FROM usage_calls').get() as object) }, { billing: 'local', usd: 0, input: 3000, output: 0 })
  } finally { m.cleanup() }
})

test('a multilingual model hears the language itself; a silent recording gives no lines', async () => {
  const m = mk()
  try {
    const f = path.join(m.root, 'own.bin'), b = Buffer.alloc(1_000_001); b.writeUInt32LE(0x67676d6c, 0); fs.writeFileSync(f, b)
    linkModel(m.ctx, 'base', f); setModel(m.ctx, 'base')
    const { p } = await m.go('QUIET')
    assert.deepEqual(p.lines, [])
    assert.match(m.calls()[0]!, /-l auto/)
  } finally { m.cleanup() }
})

test('ffmpeg reads the file when it is there: no playlist, no network, 16 kHz mono, and the wav is removed', async () => {
  const m = mk()
  try {
    setTools({ whisper: FAKE, ffmpeg: FAKE })
    await m.go('hello', 'memo.m4a')
    const [ff, wh] = m.calls()
    assert.match(ff!, /-protocol_whitelist file -format_whitelist \S+ -i \S+\/rec -map 0:a:0 -t 10800 -ar 16000 -ac 1/)
    assert.doesNotMatch(ff!, /hls|concat|http/)
    const wav = ff!.split(' ').at(-1)!
    assert.ok(wh!.includes(`-f ${wav}`) && !fs.existsSync(wav))
    await assert.rejects(m.go('NOTAUDIO', 'memo.m4a'), says(/could not be read as audio/))
  } finally { m.cleanup() }
})

test('the decoded copy is only readable by the owner, and one a stopped or killed server left behind is removed', { timeout: 20_000 }, async () => {
  const m = mk()
  try {
    setTools({ whisper: FAKE, ffmpeg: FAKE })
    const plugin = m.ctx.plugins.get('transcription')!, stop = plugin.start!(m.ctx)
    const ac = new AbortController(), run = m.go('SLOW', 'memo.m4a', ac.signal), over = assert.rejects(run, says(/stopped/))
    await waitFor(() => m.calls().length === 2) // decoded, and whisper is reading it
    const wav = m.calls()[0]!.split(' ').at(-1)!, dir = path.dirname(wav)
    assert.ok(fs.existsSync(wav) && wav.startsWith(m.root + path.sep), 'in the data folder, not the shared temp folder')
    assert.equal(fs.statSync(dir).mode & 0o077, 0)
    stop() // a quit: the process is gone before the run's own cleanup gets a turn
    assert.equal(fs.existsSync(wav), false)
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(wav, 'left by a server that was killed')
    plugin.start!(m.ctx)
    assert.equal(fs.existsSync(wav), false)
    assert.ok(fs.existsSync(path.join(m.root, 'whisper', 'ggml-base.en.bin')))
    ac.abort()
    await over
  } finally { m.cleanup() }
})

test('without ffmpeg: m4a names what to install and nothing runs; a wav whisper cannot open says so and mentions ffmpeg', async () => {
  const m = mk()
  try {
    await assert.rejects(m.go('hello', 'memo.m4a'), says(/needs ffmpeg.*Install ffmpeg \((brew|sudo apt) install ffmpeg\)/))
    assert.deepEqual(m.calls(), [])
    await assert.rejects(m.go('BAD'), says(/could not be read as audio.*ffmpeg/))
  } finally { m.cleanup() }
})

test('over the limit: the part inside is kept, the rest is not waited for, and the result says it was cut', { timeout: 20_000 }, async () => {
  const m = mk()
  try {
    const { p, cut } = await m.go('LONG')
    assert.deepEqual([cut, p.lines], [true, ['[2:59:50] just inside']])
  } finally { m.cleanup() }
})

test('a crash on Auto is tried once more on the CPU from the start; on GPU it is a plain failure', async () => {
  const m = mk()
  try {
    const { p } = await m.go('CRASH')
    assert.doesNotMatch(p.lines.join(), /half a word/)
    assert.deepEqual(m.calls().map((l) => / -ng$/.test(l)), [false, true])
    resetGpuFallback(); m.ctx.settings.put({ voiceDevice: 'gpu' }, 'owner')
    await assert.rejects(m.go('CRASH'), says(/^Transcribing this file failed\. Try again\.$/))
  } finally { m.cleanup() }
})

test('stopping kills the program', { timeout: 20_000 }, async () => {
  const m = mk()
  try {
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 300)
    await assert.rejects(m.go('SLOW', 'memo.wav', ac.signal), says(/stopped/))
  } finally { m.cleanup() }
})

test('audioProblem names what is missing and where to fix it; clock', () => {
  const a = mk(), b = mk(false)
  try {
    assert.equal(audioProblem(a.ctx), undefined)
    assert.match(audioProblem(b.ctx)!, /No speech model .* Settings > Voice/)
    setTools({ whisper: null })
    assert.match(audioProblem(a.ctx)!, /not set up .* Settings > Voice/)
    assert.deepEqual([clock(65_400), clock(3_723_000)], ['01:05', '1:02:03'])
  } finally { a.cleanup(); b.cleanup() }
})
