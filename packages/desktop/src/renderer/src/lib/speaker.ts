import { speakResponse, voiceInfo } from '../api'
import { pickEngine } from './speech'
import { vd } from './voiceApi'
import { createWavReader } from './wavStream'
import type { VoiceSettings } from '@boathouse/protocol'

// One utterance at a time: local `say` (desktop main) or OpenAI audio on a blob URL.
let speaking = false
let token = 0
let gen = 0
let speakGain = 1
const gains = new Set<GainNode>()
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

/** Schedules PCM as each WAV chunk arrives. Resolves when playback finishes or `signal` aborts. */
export async function playSpeakStream(text: string, voice: string, signal?: AbortSignal): Promise<void> {
  const mine = gen
  const res = await speakResponse(text, voice, signal)
  if (mine !== gen || signal?.aborted) return
  const body = res.body
  if (!body) return
  const reader = body.getReader()
  const wav = createWavReader()
  const ctx = new AudioContext()
  const g = ctx.createGain()
  g.gain.value = speakGain
  g.connect(ctx.destination)
  gains.add(g)
  const sources: AudioBufferSourceNode[] = []
  const owned = !signal
  if (owned) live = { ctx, sources }
  let at = ctx.currentTime + 0.05
  const dead = () => (owned && mine !== gen) || !!signal?.aborted
  const halt = () => { reader.cancel().catch(() => {}); for (const s of sources) { try { s.stop() } catch { /* not started */ } }; void ctx.close().catch(() => {}) }
  const onAbort = () => halt()
  signal?.addEventListener('abort', onAbort)
  try {
    while (!dead()) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const pcm = wav.push(value)
      if (!pcm?.length || dead()) continue
      const buf = ctx.createBuffer(1, pcm.length, wav.rate())
      const ch = buf.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 32768
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(g)
      const start = Math.max(at, ctx.currentTime)
      src.start(start)
      at = start + buf.duration
      sources.push(src)
    }
    const wait = Math.max(0, at - ctx.currentTime)
    if (wait > 0 && !dead()) await new Promise((r) => setTimeout(r, wait * 1000))
  } finally {
    signal?.removeEventListener('abort', onAbort)
    gains.delete(g)
    if (owned && live?.ctx === ctx) drop()
    else if (!owned) halt()
  }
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
      await playSpeakStream(text, s.openaiVoice)
      if (my !== token) return
    } else await vd().say(text)
  } catch { /* speech is best-effort */ } finally {
    if (my === token) { drop(); setSpeaking(false) }
  }
}
