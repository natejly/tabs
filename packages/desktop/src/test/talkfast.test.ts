import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContinuation } from '../renderer/src/lib/talk/continuation'
import { canSpeculate, completeness, firstAudioMs, holdFor, MIN_HOLD_MS, OPEN_HOLD_MS } from '../renderer/src/lib/talk/endpoint'
import { createSegmenter } from '../renderer/src/lib/talk/vad'
import { createBargeIn } from '../renderer/src/lib/talk/bargein'
import { createEarlyTurn } from '../renderer/src/lib/talk/early'
import { createLatencyTracker, fmtLatency } from '../renderer/src/lib/talk/latency'
import { chunkSentences, createSentenceChunker } from '../renderer/src/lib/talk/chunk'

// ---- endpoint ----
test('endpoint: completeness reads punctuation and trailing connectors', () => {
  assert.equal(completeness(undefined), 'unknown')
  assert.equal(completeness('What time is it?'), 'complete')
  assert.equal(completeness('Sounds good.'), 'complete')
  assert.equal(completeness('I was thinking, '), 'open')
  assert.equal(completeness('Well...'), 'open')
  assert.equal(completeness('I want to go to the'), 'open')
  assert.equal(completeness('Remind me about the dentist'), 'neutral')
})
test('endpoint: hold is the floor for a finished sentence, longer when trailing off, scales with length', () => {
  assert.ok(MIN_HOLD_MS >= 500 && MIN_HOLD_MS <= 700) // short, because the continuation safety net covers a too-early end
  assert.equal(holdFor({ text: 'Okay, thanks.', maxMs: 1000 }), MIN_HOLD_MS)
  assert.equal(holdFor({ text: 'and then', maxMs: 700 }), OPEN_HOLD_MS) // open: the ceiling, unchanged by the shorter floor
  assert.equal(holdFor({ text: 'and then', maxMs: 3000 }), 3000)
  assert.equal(holdFor({ maxMs: 700 }), Math.round((MIN_HOLD_MS + OPEN_HOLD_MS) / 2)) // no transcript yet: the middle
  assert.ok(holdFor({ text: 'remind me about the dentist', maxMs: 700 }) > MIN_HOLD_MS) // unfinished wording waits longer
  const short = holdFor({ text: 'remind me about the dentist', maxMs: 700 })
  const long = holdFor({ text: 'I wanted to talk through the whole plan for the trip before we book anything at all tomorrow', maxMs: 700 })
  assert.ok(long > short) // adaptive: more said, more pause allowed
  assert.equal(holdFor({ text: 'I wanted to talk through the whole plan for the trip before we book anything at all tomorrow', maxMs: 700, tailDrop: true }), long - 100)
  assert.equal(holdFor({ text: 'x.', maxMs: 100 }), MIN_HOLD_MS) // never below the floor
})
test('endpoint: a 600ms pause does not end the turn, a long one does', () => {
  const ends: number[] = []
  const seg = createSegmenter({ sampleRate: 1000, minSpeechMs: 50, prerollMs: 0, silenceMs: () => holdFor({ text: 'so I was thinking about the trip', maxMs: 700 }), onUtterance: (_p, ms) => ends.push(ms) })
  const run = (ms: number, amp: number) => { for (let i = 0; i < ms; i += 10) seg.push(new Float32Array(10).fill(amp)) }
  run(500, 0.3); run(600, 0); run(500, 0.3); run(600, 0)
  assert.equal(ends.length, 0) // two brief pauses: still one turn
  run(2000, 0)
  assert.equal(ends.length, 1)
})
test('endpoint: a finished phrase starts the model before the hold ends', () => {
  assert.equal(canSpeculate('what time is it'), true)
  assert.equal(canSpeculate('and then'), false)
  assert.equal(firstAudioMs({ text: 'what time is it', maxMs: 500, sttMs: 180, ttftMs: 220, ttsMs: 140 }), holdFor({ text: 'what time is it', maxMs: 500 })) // hold dominates
  assert.equal(firstAudioMs({ text: 'and then', maxMs: 500, sttMs: 180, ttftMs: 220, ttsMs: 140 }), 1800 + 260 + 220 + 140 - 260) // open line: waits the full hold, then speaks
})

// ---- segmenter: adaptive hold, quiet, progress, tail ----
const SR = 1000
const f = (ms: number, amp: number) => new Float32Array(ms).fill(amp)
const feed = (s: ReturnType<typeof createSegmenter>, ms: number, amp: number) => { for (let i = 0; i < ms; i += 20) s.push(f(20, amp)) }

test('segmenter: quiet fires once at the short threshold, the turn ends at the dynamic hold, with the speculative audio length', () => {
  const log: string[] = []
  let hold = 700, quietLen = -1
  const got: { endedAgoMs: number; quietLen: number | null }[] = []
  const s = createSegmenter({
    sampleRate: SR, quietMs: 250, silenceMs: () => hold,
    onQuiet: (pcm) => { log.push('quiet'); quietLen = pcm.length },
    onUtterance: (_p, _ms, i) => { log.push('utt'); got.push(i) },
  })
  feed(s, 1000, 0); feed(s, 600, 0.1)
  feed(s, 240, 0); assert.deepEqual(log, [])
  feed(s, 20, 0); assert.deepEqual(log, ['quiet'])
  hold = 300 // the transcript came back complete: shorter hold, ends at once
  feed(s, 40, 0)
  assert.deepEqual(log, ['quiet', 'utt'])
  assert.equal(got[0]!.quietLen, quietLen)
  assert.ok(got[0]!.endedAgoMs >= 300)
})
test('segmenter: speech resuming after quiet tells the caller and invalidates the speculative transcript', () => {
  let resumes = 0
  const got: { endedAgoMs: number; quietLen: number | null }[] = []
  let quiets = 0
  const s = createSegmenter({ sampleRate: SR, quietMs: 250, silenceMs: 500, onResume: () => { resumes++ }, onQuiet: () => { quiets++ }, onUtterance: (_p, _m, i) => { got.push(i) } })
  feed(s, 600, 0.1); feed(s, 300, 0); assert.equal(resumes, 0)
  feed(s, 400, 0.1) // a thinking pause, then more
  assert.equal(resumes, 1)
  assert.equal(quiets, 1)
  feed(s, 260, 0); assert.equal(quiets, 2)
  feed(s, 260, 0)
  assert.ok(got[0] && got[0].quietLen !== null)
})
test('segmenter: rolling progress while speaking, never during silence', () => {
  const sizes: number[] = []
  const s = createSegmenter({ sampleRate: SR, progressMs: 1000, silenceMs: 800, onProgress: (p) => sizes.push(p.length), onUtterance: () => {} })
  feed(s, 3200, 0.1)
  assert.equal(sizes.length, 3)
  assert.ok(sizes[0]! >= 1000 && sizes[0]! < sizes[1]!)
})
test('segmenter: a falling voice reports tailDrop to the hold function', () => {
  const seen: boolean[] = []
  const s = createSegmenter({ sampleRate: SR, quietMs: 100, silenceMs: (i) => { seen.push(i.tailDrop); return 400 }, onUtterance: () => {} })
  feed(s, 800, 0.2); feed(s, 300, 0.03); feed(s, 500, 0) // loud, then a 300 ms trail-off, then quiet
  assert.ok(seen.includes(true))
  const flat: boolean[] = []
  const s2 = createSegmenter({ sampleRate: SR, quietMs: 100, silenceMs: (i) => { flat.push(i.tailDrop); return 400 }, onUtterance: () => {} })
  feed(s2, 1000, 0.2); feed(s2, 500, 0)
  assert.ok(!flat.includes(true))
})

// ---- barge-in ----
function barge(opts: { echoMs?: number } = {}) {
  const log: string[] = []
  const b = createBargeIn({ ...opts, duck: () => log.push('duck'), restore: () => log.push('restore'), cut: () => log.push('cut') })
  return { b, log }
}
test('barge-in: speech over our voice ducks on the first frame and cuts within 200 ms', () => {
  const { b, log } = barge()
  b.playbackStarted()
  b.frame(0, 160) // past the echo window
  assert.equal(b.frame(0.1, 64), false) // 64 ms, ducked, not yet a turn
  assert.deepEqual(log, ['duck'])
  assert.equal(b.frame(0.1, 64), true) // 128 ms of speech
  assert.deepEqual(log, ['duck', 'cut'])
})
test('early turn: the same phrase is one model call; more speech drops it', async () => {
  const calls: string[] = []
  let release: (v: { said: string; handoff: boolean }) => void = () => {}
  const early = createEarlyTurn((text, signal, onDelta) => {
    calls.push(text)
    return new Promise((res, rej) => {
      release = res
      signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      onDelta('Hi.')
    })
  })
  early.note('what time is it')
  early.note('what time is it')
  assert.deepEqual(calls, ['what time is it'])
  early.note('and then')
  assert.equal(calls.length, 1)
  early.note('what time is it')
  const spoken: string[] = []
  const hit = early.take('what time is it')
  assert.ok(hit)
  const pending = hit!.speak((d) => spoken.push(d))
  assert.deepEqual(spoken, ['Hi.'])
  release({ said: 'Hi.', handoff: false })
  assert.deepEqual(await pending, { said: 'Hi.', handoff: false })
  assert.equal(early.take('what time is it'), null)
})
test('early turn: a final that differs only in case and punctuation still takes the speculative call', () => {
  const calls: string[] = []
  const early = createEarlyTurn((text) => { calls.push(text); return new Promise(() => {}) })
  early.note('what time is it in tokyo')
  early.note('What time is it in Tokyo?') // same words: no second call
  assert.equal(calls.length, 1)
  assert.ok(early.take('What time is it in Tokyo?'))
  early.note('what time is it')
  assert.equal(early.take('What time was it?'), null) // different words: dropped
})
test('continuation: speaking again before reply audio cancels the turn and merges the text', () => {
  const c = createContinuation()
  assert.equal(c.speech(), false) // nothing sent
  c.sent('what is the weather')
  assert.equal(c.speech(), true)
  assert.equal(c.speech(), false) // only once
  assert.equal(c.merge(' in Boston tomorrow.'), 'what is the weather in Boston tomorrow.')
  assert.equal(c.merge('next'), 'next') // carry used up
  c.sent('hello there')
  c.settled() // reply audio started: this is a barge-in, not a continuation
  assert.equal(c.speech(), false)
  c.sent('and also')
  c.speech()
  assert.equal(c.merge(''), 'and also') // noise: the carried turn is sent again alone
  assert.equal(c.carrying, false)
})
test('barge-in: a cough ducks then restores, and never cuts', () => {
  const { b, log } = barge()
  b.playbackStarted()
  b.frame(0.01, 200)
  b.frame(0.2, 64) // spike
  for (let i = 0; i < 3; i++) b.frame(0.01, 64)
  assert.deepEqual(log, ['duck', 'restore'])
  assert.equal(b.ducked, false)
})
test('barge-in: mic energy in the first 150 ms of a chunk is our own echo', () => {
  const { b, log } = barge()
  b.playbackStarted()
  b.frame(0.3, 64); b.frame(0.3, 64)
  assert.deepEqual(log, [])
  b.frame(0.3, 64) // 192 ms in
  assert.deepEqual(log, ['duck'])
})
test('barge-in: nothing happens while we are silent, and a new chunk restores a duck', () => {
  const { b, log } = barge()
  assert.equal(b.frame(0.5, 64), false)
  assert.deepEqual(log, [])
  b.playbackStarted(); b.frame(0, 200); b.frame(0.3, 64)
  b.playbackStarted()
  assert.deepEqual(log, ['duck', 'restore'])
  b.playbackStopped(); b.frame(0.5, 64)
  assert.deepEqual(log, ['duck', 'restore'])
})

test('stt: partials are capped per call; stop() ends partials and speculation but a final still completes', async () => {
  const { s, calls } = sttRig()
  for (let i = 0; i < 6; i++) { s.progress(new Float32Array(i + 1)); calls.at(-1)!.res('x'); await tick() }
  assert.equal(calls.length, 3) // maxPartials 3
  const s2 = sttRig()
  s2.s.stop(); s2.s.progress(new Float32Array(1)); s2.s.quiet(new Float32Array(1))
  assert.equal(s2.calls.length, 0)
  const fin = s2.s.final(new Float32Array(4), null); s2.calls[0]!.res('bye'); assert.equal(await fin, 'bye')
})

// ---- latency ----
test('latency: marks measure from the end of speech, first mark wins, speech end can be in the past', () => {
  let t = 10_000
  const l = createLatencyTracker(() => t)
  assert.equal(l.mark('audio'), null)
  assert.equal(l.speechEnded(300), null) // speech actually ended 300 ms before the hold finished
  l.mark('endpoint')
  t += 200; l.mark('transcript')
  t += 50; l.mark('sent', true); l.mark('sent', false)
  t += 350; l.mark('token')
  t += 100; l.mark('chunk')
  t += 200; l.mark('audio'); l.mark('audio'); t += 999; l.mark('token')
  assert.deepEqual(l.current, { toEndpoint: 300, toTranscript: 500, toSent: 550, specHit: true, toFirstToken: 900, toFirstChunk: 1000, toFirstAudio: 1200 })
  assert.equal(fmtLatency(l.current), 'hold 0.3s · STT 0.5s · sent 0.6s (spec) · token 0.9s · chunk 1.0s · audio 1.2s')
  assert.equal(fmtLatency({}), 'hold - · STT - · sent - · token - · chunk - · audio -')
  assert.deepEqual(l.report(), l.current)
  assert.equal(l.report(), null) // once per turn
  l.speechEnded(0); l.mark('endpoint')
  assert.deepEqual(l.speechEnded(0), { toEndpoint: 0 }) // an unreported turn comes back on the next one
})

// ---- first-clause chunking ----
test('chunker: first chunk leaves at a clause comma with 3+ words, without waiting for the sentence end', () => {
  const c = createSentenceChunker()
  assert.deepEqual(c.push('Well I think, that works fine for me and the'), ['Well I think,'])
  assert.deepEqual(c.push(' team. '), ['that works fine for me and the team.'])
})
test('chunker: no punctuation at all: cut after eight whole words, never mid-word', () => {
  const c = createSentenceChunker()
  assert.deepEqual(c.push('one two three four five six seven eig'), [])
  assert.deepEqual(c.push('ht nine ten'), ['one two three four five six seven eight'])
})
test('chunker: a short comma lead-in does not split ("Yes, " is two words at most)', () => {
  assert.deepEqual(chunkSentences('Yes, that is right.'), ['Yes, that is right.'])
})
test('chunker: only the first chunk is clause-split', () => {
  const c = createSentenceChunker()
  const out = [...c.push('Well I think, that works fine. Then again, we could also wait for the next release, if you want that instead. '), ...c.flush()]
  assert.equal(out[0], 'Well I think,')
  assert.ok(out.slice(1).every((x) => !/^Then again,$/.test(x)))
})

// ---- turn STT ----
import { createTurnStt } from '../renderer/src/lib/talk/stt'
function sttRig() {
  const calls: { n: number; kind: string; partial: boolean; res: (t: string) => void; rej: (e: unknown) => void }[] = []
  const s = createTurnStt({ maxPartials: 3, run: (pcm, kind) => new Promise<string>((res, rej) => { calls.push({ n: pcm.length, kind, partial: kind === 'partial', res, rej }) }) })
  return { s, calls }
}
const tick = () => new Promise((r) => setImmediate(r))
test('stt: one rolling partial at a time; its text is the running guess', async () => {
  const { s, calls } = sttRig()
  s.progress(new Float32Array(10)); s.progress(new Float32Array(20))
  assert.equal(calls.length, 1)
  calls[0]!.res('hello there'); await tick()
  assert.equal(s.text, 'hello there')
  s.progress(new Float32Array(30)); assert.equal(calls.length, 2)
})
test('stt: the speculative transcript is reused when no speech resumed (no second request)', async () => {
  const { s, calls } = sttRig()
  s.quiet(new Float32Array(100))
  const fin = s.final(new Float32Array(400), 100)
  calls[0]!.res('turn it off.')
  assert.equal(await fin, 'turn it off.')
  assert.equal(calls.length, 1)
  assert.equal(s.text, undefined) // the turn is over
})
test('stt: speech resumed after quiet: transcribes everything fresh', async () => {
  const { s, calls } = sttRig()
  s.quiet(new Float32Array(100))
  const fin = s.final(new Float32Array(900), null)
  assert.equal(calls.length, 2)
  assert.equal(calls[1]!.n, 900); assert.equal(calls[1]!.kind, 'final'); assert.equal(calls[0]!.kind, 'spec')
  calls[1]!.res('the whole thing'); assert.equal(await fin, 'the whole thing')
})
test('stt: a failed speculative request falls back to a fresh one; stale partials are ignored', async () => {
  const { s, calls } = sttRig()
  s.progress(new Float32Array(5))
  s.quiet(new Float32Array(100))
  const fin = s.final(new Float32Array(300), 100)
  calls[1]!.rej(new Error('net')); await tick()
  assert.equal(calls.length, 3)
  calls[2]!.res('ok'); assert.equal(await fin, 'ok')
  calls[0]!.res('stale'); await tick()
  assert.equal(s.text, undefined)
})
