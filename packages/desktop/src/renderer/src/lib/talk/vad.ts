export interface SegmenterOpts {
  sampleRate: number
  threshold?: number
  silenceMs?: number
  minSpeechMs?: number
  prerollMs?: number
  maxUtteranceMs?: number
  onLevel?(rms: number): void
  onSpeechStart?(): void
  onUtterance(pcm: Float32Array, ms: number): void
  onDiscard?(): void
}

const rms = (f: Float32Array): number => {
  let s = 0
  for (let i = 0; i < f.length; i++) s += f[i]! * f[i]!
  return f.length ? Math.sqrt(s / f.length) : 0
}

/** Energy VAD with preroll, hangover and hysteresis. Time comes from sample counts only. */
export function createSegmenter(o: SegmenterOpts) {
  const on = o.threshold ?? 0.015
  const off = on * 0.6
  const ms = (n: number) => (n * 1000) / o.sampleRate
  const silenceMs = o.silenceMs ?? 700, minSpeechMs = o.minSpeechMs ?? 250
  const prerollMs = o.prerollMs ?? 300, maxMs = o.maxUtteranceMs ?? 30000
  let pre: Float32Array[] = [], preN = 0
  let buf: Float32Array[] | null = null
  let speechN = 0, silentN = 0

  const finish = () => {
    const frames = buf!, voicedMs = ms(speechN - silentN)
    buf = null; speechN = silentN = 0
    if (voicedMs < minSpeechMs) return o.onDiscard?.()
    const n = frames.reduce((a, f) => a + f.length, 0), pcm = new Float32Array(n)
    let at = 0
    for (const f of frames) { pcm.set(f, at); at += f.length }
    o.onUtterance(pcm, ms(n))
  }

  return {
    push(frame: Float32Array): void {
      const level = rms(frame)
      o.onLevel?.(level)
      if (!buf) {
        if (level < on) {
          pre.push(frame); preN += frame.length
          while (pre.length > 1 && ms(preN - pre[0]!.length) >= prerollMs) preN -= pre.shift()!.length
          return
        }
        buf = [...pre, frame]; pre = []; preN = 0
        speechN = frame.length; silentN = 0
        o.onSpeechStart?.()
      } else {
        buf.push(frame); speechN += frame.length
        silentN = level >= off ? 0 : silentN + frame.length
      }
      if (ms(silentN) >= silenceMs || ms(speechN) >= maxMs) finish()
    },
    reset(): void { pre = []; preN = 0; buf = null; speechN = silentN = 0 },
  }
}
