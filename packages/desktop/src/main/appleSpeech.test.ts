import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkWav, createAppleSpeech, supportsAppleSpeech, type RunOutcome } from './appleSpeech'
import { findAudioService } from './audioServiceLogic'

function wav(rate = 16000, channels = 1, bits = 16, samples = 8): Uint8Array {
  const b = new Uint8Array(44 + samples * 2), v = new DataView(b.buffer)
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF'); s(8, 'WAVE'); s(12, 'fmt '); v.setUint16(20, 1, true); v.setUint16(22, channels, true); v.setUint32(24, rate, true); v.setUint16(34, bits, true); s(36, 'data')
  return b
}

test('only macOS 26 and later (Darwin 25+) is supported', () => {
  assert.deepEqual([supportsAppleSpeech('darwin', '25.0.0'), supportsAppleSpeech('darwin', '24.6.0'), supportsAppleSpeech('linux', '30.0.0')], [true, false, false])
})

test('checkWav accepts 16 kHz mono 16-bit and refuses everything else', () => {
  assert.equal(checkWav(wav()), true)
  for (const bad of [wav(44100), wav(16000, 2), wav(16000, 1, 8), new Uint8Array(10), new Uint8Array(60), new Uint8Array(50_000_000)]) assert.equal(checkWav(bad), false)
})

function host(answers: Record<string, RunOutcome>, helper: string | undefined = '/h') {
  const calls: string[][] = []
  let temps = 0, done = 0
  const speech = createAppleSpeech({
    helper: () => helper,
    run: async (_b, args) => { calls.push(args); return answers[args[0]!] ?? 'error' },
    tempWav: async () => { temps++; return { path: '/tmp/x.wav', done: () => { done++ } } },
  })
  return { speech, calls, temps: () => temps, done: () => done }
}

test('available lists locales once, and is empty with no helper', async () => {
  const h = host({ available: { code: 0, stdout: '{"value":"en-US,fr-FR"}' } })
  assert.deepEqual(await h.speech.available(), ['en-US', 'fr-FR'])
  await h.speech.available()
  assert.equal(h.calls.length, 1)
  assert.deepEqual(await host({}, undefined).speech.available(), [])
})

test('prepare dedupes a running download, keeps a good answer and maps exit codes', async () => {
  const h = host({ prepare: { code: 0, stdout: '{"value":"en-US"}' } })
  const [a, b] = await Promise.all([h.speech.prepare('en-US'), h.speech.prepare('en-US')])
  assert.deepEqual([a, b], [{ ok: true, value: 'en-US' }, { ok: true, value: 'en-US' }])
  await h.speech.prepare('en-US')
  assert.equal(h.calls.length, 1)
  assert.deepEqual(await host({ prepare: { code: 2, stdout: '' } }).speech.prepare('xx'), { ok: false, code: 'unsupported-locale' })
  assert.deepEqual(await host({ prepare: { code: 3, stdout: '' } }).speech.prepare('en-US'), { ok: false, code: 'unavailable' })
  assert.deepEqual(await host({ prepare: 'timeout' }).speech.prepare('en-US'), { ok: false, code: 'failed' })
  assert.deepEqual(await h.speech.prepare('en-US; rm -rf /'), { ok: false, code: 'unsupported-locale' }) // never reaches argv
})

test('transcribe checks the clip, deletes the temp file, and forgets a locale that failed', async () => {
  const h = host({ prepare: { code: 0, stdout: '{"value":"en-US"}' }, transcribe: { code: 1, stdout: '' } })
  assert.deepEqual(await h.speech.transcribe('en-US', new Uint8Array(100)), { ok: false, code: 'failed' })
  assert.equal(h.temps(), 0)
  await h.speech.prepare('en-US')
  assert.deepEqual(await h.speech.transcribe('en-US', wav()), { ok: false, code: 'failed' })
  assert.equal(h.done(), 1)
  await h.speech.prepare('en-US') // the failure dropped the cached answer, so this asks the helper again
  assert.equal(h.calls.filter((c) => c[0] === 'prepare').length, 2)
  const ok = host({ transcribe: { code: 0, stdout: '{"value":"hello there"}' } })
  assert.deepEqual(await ok.speech.transcribe('en-US', wav()), { ok: true, value: 'hello there' })
})

test('the audio service is the Utility process named audio.mojom.AudioService', () => {
  const ms = [{ pid: 1, type: 'Browser' }, { pid: 2, type: 'Utility', serviceName: 'network.mojom.NetworkService' }, { pid: 3, type: 'Utility', serviceName: 'audio.mojom.AudioService' }]
  assert.equal(findAudioService(ms)?.pid, 3)
  assert.equal(findAudioService(ms.slice(0, 2)), undefined)
})
