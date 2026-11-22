import { speakResponse, voiceInfo } from '../api'
import { pickEngine } from './speech'
import { vd } from '../plugins/voice/voiceApi'
import { createWavReader } from './wavStream'
import type { VoiceSettings } from '@boathouse/protocol'

// One utterance at a time: local `say` (desktop main) or OpenAI audio on a blob URL.
let speaking = false
let token = 0
let gen = 0
let speakGain = 1
const gains = new Set<GainNode>()
let meter: AnalyserNode | null = null
const meterBuf = new Uint8Array(256)
let audio: HTMLAudioElement | null = null
let url: string | null = null
let live: { ctx: AudioContext; sources: AudioBufferSourceNode[] } | null = null
const subs = new Set<() => void>()
const setSpeaking = (v: boolean) => { speaking = v; subs.forEach((f) => f()) }

export const subscribeSpeaking = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const isSpeaking = () => speaking
/** Barge-in ducks every in-flight streamed utterance. */
export function setSpeakGain(v: number): void { speakGain = v; for (const g of gains) g.gain.value = v }

function drop() {
  audio?.pause(); audio = null
  if (url) { URL.revokeObjectURL(url); url = null }
  if (live) {
    for (const s of live.sources) { try { s.stop() } catch { /* not started */ } }
    void live.ctx.close().catch(() => {})
    live = null
  }
}

/** Playback RMS (0..1) from the current speak graph. 0 when nothing is playing through Web Audio. */
export function outputLevel(): number {
  const a = meter
  if (!a || a.context.state === 'closed') return 0
  a.getByteTimeDomainData(meterBuf)
  let s = 0
  for (let i = 0; i < meterBuf.length; i++) {
    const v = (meterBuf[i]! - 128) / 128
    s += v * v
  }
  return Math.sqrt(s / meterBuf.length)
}

function tap(ctx: AudioContext, gain: GainNode): AnalyserNode {
  const a = ctx.createAnalyser()
  a.fftSize = meterBuf.length
  gain.connect(a)
  a.connect(ctx.destination)
  return a
}

/** One clock so the next sentence starts where the previous ended, at the WAV's own sample rate. */
export interface AudioClock { ctx: AudioContext; gain: GainNode; at: number; sources: AudioBufferSourceNode[] }
export function createAudioClock(): AudioClock {
  const ctx = new AudioContext()
  const gain = ctx.createGain()
  gain.gain.value = speakGain
  meter = tap(ctx, gain)
  gains.add(gain)
  return { ctx, gain, at: ctx.currentTime, sources: [] }
}
export function stopAudioClock(clock: AudioClock): void {
  for (const s of clock.sources) { try { s.stop() } catch { /* not started */ } }
  clock.sources.length = 0
  try { clock.at = clock.ctx.currentTime } catch { /* closed */ }
}
export function closeAudioClock(clock: AudioClock): void {
  stopAudioClock(clock)
  gains.delete(clock.gain)
  if (meter?.context === clock.ctx) meter = null
  void clock.ctx.close().catch(() => {})
}

/** Schedules PCM as each WAV chunk arrives. Resolves when playback finishes or `signal` aborts. A shared clock chains sentences with no gap. */
export async function playSpeakStream(text: string, voice: string, signal?: AbortSignal, o?: { wpm?: number; clock?: AudioClock; pending?: Promise<Response> }): Promise<void> {
  const mine = gen
  const clock = o?.clock
  const res = await (o?.pending ?? speakResponse(text, voice, signal, o?.wpm))
  if ((mine !== gen && !clock) || signal?.aborted) return
  const body = res.body
  if (!body) return
  const reader = body.getReader()
  const wav = createWavReader()
  const ctx = clock?.ctx ?? new AudioContext()
  const g = clock?.gain ?? ctx.createGain()
  let tapNode: AnalyserNode | null = null
  if (!clock) { g.gain.value = speakGain; tapNode = tap(ctx, g); if (!meter) meter = tapNode; gains.add(g) }
  const sources = clock?.sources ?? []
  const owned = !signal && !clock
  if (owned) live = { ctx, sources }
  let at = clock ? Math.max(clock.at, ctx.currentTime) : ctx.currentTime + 0.02
  let faded = false
  const dead = () => ((owned || !clock) && mine !== gen) || !!signal?.aborted
  const halt = () => {
    reader.cancel().catch(() => {})
    for (const s of sources) { try { s.stop() } catch { /* not started */ } }
    if (!clock) void ctx.close().catch(() => {})
  }
  const onAbort = () => halt()
  signal?.addEventListener('abort', onAbort)
  try {
    while (!dead()) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const pcm = wav.push(value)
      if (!pcm?.length || dead()) continue
      // The buffer rate is the WAV header, so 24 kHz audio is not played as 16 kHz.
      const buf = ctx.createBuffer(1, pcm.length, wav.rate())
      const ch = buf.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 32768
      // Soften the join onto the previous sentence. Later blocks of this sentence are left alone.
      if (!faded) {
        faded = true
        const n = Math.min(ch.length, Math.floor(wav.rate() * 0.005))
        for (let i = 0; i < n; i++) ch[i]! *= i / n
      }
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(g)
      const start = Math.max(at, ctx.currentTime)
      src.start(start)
      at = start + buf.duration
      sources.push(src)
    }
    if (clock) clock.at = at
    const wait = Math.max(0, at - ctx.currentTime)
    if (wait > 0 && !dead()) await new Promise((r) => setTimeout(r, wait * 1000))
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (!clock) { gains.delete(g); if (meter === tapNode) meter = null }
    if (owned && live?.ctx === ctx) drop()
    else if (!owned && !clock) halt()
  }
}

/**
 * Local (macOS) speech played in this page: main renders `say` to WAV, Web Audio plays it. Page playback is the reference
 * Chromium's echo canceller subtracts from the mic, so the Bot does not hear itself; `say` on the speakers bypassed that.
 * False when rendering is unavailable (old main process, not macOS), so the caller can fall back to `say`.
 */
export async function playLocalSpeech(text: string, o?: { signal?: AbortSignal; clock?: AudioClock; render?: (t: string) => Promise<Uint8Array | null> }): Promise<boolean> {
  const render = o?.render ?? vd().sayAudio?.bind(vd())
  if (!render) return false
  const mine = gen
  const clock = o?.clock
  const bytes = await render(text).catch(() => null)
  if (!bytes?.length) return false
  if (o?.signal?.aborted || (!clock && mine !== gen)) return true
  const ctx = clock?.ctx ?? new AudioContext()
  let buf: AudioBuffer
  try { buf = await ctx.decodeAudioData(bytes.slice().buffer) } catch { if (!clock) void ctx.close().catch(() => {}); return false }
  if (o?.signal?.aborted || (!clock && mine !== gen)) { if (!clock) void ctx.close().catch(() => {}); return true }
  const g = clock?.gain ?? ctx.createGain()
  let tapNode: AnalyserNode | null = null
  if (!clock) { g.gain.value = speakGain; tapNode = tap(ctx, g); meter = tapNode; gains.add(g) }
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.connect(g)
  const start = Math.max(clock?.at ?? 0, ctx.currentTime + 0.01)
  src.start(start)
  const sources = clock?.sources ?? []
  sources.push(src)
  if (clock) clock.at = start + buf.duration
  else live = { ctx, sources }
  await new Promise<void>((resolve) => {
    const fin = () => { o?.signal?.removeEventListener('abort', stop); resolve() }
    const stop = () => { try { src.stop() } catch { /* not started */ } fin() }
    src.onended = fin
    o?.signal?.addEventListener('abort', stop)
  })
  if (!clock) { gains.delete(g); if (meter === tapNode) meter = null; if (live?.ctx === ctx) drop() }
  return true
}

export function stopSpeaking(): void {
  gen++
  if (!speaking && !audio && !live) return
  token++
  drop()
  void vd().stopSaying().catch(() => {})
  setSpeaking(false)
}

export async function speak(text: string, s: VoiceSettings): Promise<void> {
  stopSpeaking()
  const my = ++token
  setSpeaking(true)
  try {
    const hasKey = !!(await voiceInfo().catch(() => null))?.openaiVoices.length
    if (my !== token) return
    if (pickEngine(s, !!hasKey) === 'openai') {
      try { await playSpeakStream(text, s.openaiVoice, undefined, { wpm: s.speechWpm }) } catch {
        // cloud voice failed (502, 429, offline): say this one locally
        if (my !== token) return
        if (!(await playLocalSpeech(text))) await vd().say(text)
      }
      if (my !== token) return
    } else if (!(await playLocalSpeech(text))) await vd().say(text)
  } catch { /* speech is best-effort */ } finally {
    if (my === token) { drop(); setSpeaking(false) }
  }
}
