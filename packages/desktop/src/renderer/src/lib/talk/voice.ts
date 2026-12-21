import { speechSpeed } from '@boathouse/protocol'
import { speakAudio } from '../../api'

/** What reads a reply aloud: the cloud voice when the server has a key, else this Mac's voice (rendered to WAV so the page plays it). */
export interface VoiceOpts { engine: 'openai' | 'local'; openaiVoice: string; sayVoice: string; wpm: number }


/**
 * Plays everything through one AudioContext, so Chromium's echo canceller (which subtracts what the page plays from the mic) has the Bot's voice
 * as its reference and the Bot does not hear itself. One clock chains the sentences with no gap; stop() cuts whatever is queued or playing.
 */
export function createVoice(o: VoiceOpts) {
  const ctx = new AudioContext()
  const gain = ctx.createGain()
  const meter = ctx.createAnalyser()
  meter.fftSize = 256
  gain.connect(meter); meter.connect(ctx.destination)
  const buf = new Uint8Array(meter.fftSize)
  let at = 0
  let sources: AudioBufferSourceNode[] = []
  let gen = 0
  const talk = () => window.desktop?.talk

  const play = async (bytes: ArrayBuffer, signal: AbortSignal): Promise<boolean> => {
    let audio: AudioBuffer
    try { audio = await ctx.decodeAudioData(bytes.slice(0)) } catch { return false }
    if (signal.aborted) return true
    const src = ctx.createBufferSource()
    src.buffer = audio
    src.connect(gain)
    const start = Math.max(at, ctx.currentTime + 0.01)
    src.start(start)
    at = start + audio.duration
    sources.push(src)
    await new Promise<void>((resolve) => {
      const done = () => { signal.removeEventListener('abort', stop); sources = sources.filter((s) => s !== src); resolve() }
      const stop = () => { try { src.stop() } catch { /* not started */ } done() }
      src.onended = done
      signal.addEventListener('abort', stop)
    })
    return true
  }
  /** The browser's own voice: the last resort (no Mac helper, not macOS). It cannot be echo-cancelled. */
  const browser = (text: string, signal: AbortSignal) => new Promise<void>((resolve) => {
    if (typeof SpeechSynthesisUtterance === 'undefined' || !('speechSynthesis' in window)) return resolve()
    const u = new SpeechSynthesisUtterance(text)
    u.rate = Math.max(0.5, Math.min(2, o.wpm / 160))
    const stop = () => { speechSynthesis.cancel(); resolve() }
    u.onend = u.onerror = () => { signal.removeEventListener('abort', stop); resolve() }
    signal.addEventListener('abort', stop)
    speechSynthesis.speak(u)
  })

  return {
    /** Speaks one chunk; resolves when it has finished or was cut. */
    async say(text: string, signal: AbortSignal): Promise<void> {
      if (signal.aborted) return
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {})
      const mine = gen
      if (o.engine === 'openai') {
        try { if (await play(await speakAudio(text, o.openaiVoice, speechSpeed(o.wpm), signal), signal)) return } catch { if (signal.aborted || mine !== gen) return /* the cloud voice failed: this Mac's voice takes this one */ }
      }
      const t = talk()
      const wav = t ? await t.sayAudio(text, { voice: o.sayVoice || undefined, wpm: o.wpm }).catch(() => null) : null
      if (signal.aborted || mine !== gen) return
      if (wav?.length && (await play(wav.slice().buffer as ArrayBuffer, signal))) return
      if (t) { const off = () => void t.stopSaying(); signal.addEventListener('abort', off, { once: true }); await t.say(text, { voice: o.sayVoice || undefined, wpm: o.wpm }).catch(() => {}); signal.removeEventListener('abort', off); return }
      await browser(text, signal)
    },
    stop(): void {
      gen++
      for (const s of sources) { try { s.stop() } catch { /* not started */ } }
      sources = []; at = ctx.currentTime
      if ('speechSynthesis' in window) speechSynthesis.cancel()
      void talk()?.stopSaying().catch(() => {})
    },
    /** Barge-in ducks the voice to this volume (1 restores it). */
    volume(v: number): void { gain.gain.value = v },
    /** Playback level, 0..1 (RMS), for the call card. */
    level(): number {
      meter.getByteTimeDomainData(buf)
      let s = 0
      for (const b of buf) { const x = (b - 128) / 128; s += x * x }
      return Math.sqrt(s / buf.length)
    },
    close(): void { this.stop(); void ctx.close().catch(() => {}) },
  }
}
export type Voice = ReturnType<typeof createVoice>
